import assert from "node:assert/strict";
import { cp, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { before, describe, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { parse, render } from "../assets/render.js";
import { createApp } from "../simp.js";
import { logged, root, withCopy } from "./helpers.js";

const app = createApp(root);
const get = (url, init) => app(new Request(`http://localhost${url}`, init));
const text = async (url, init) => (await get(url, init)).text();

describe("pages", () => {
  test("serves an exact route inside the layout", async () => {
    const response = await get("/");
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/html; charset/);
    assert.match(html, /<main><h1>home<\/h1>\s*<\/main>/);
    assert.match(html, /<title>simp<\/title>/);
  });

  test("serves a directory index with or without a trailing slash", async () => {
    assert.match(await text("/docs"), /<h1>docs/);
    assert.match(await text("/docs/"), /<h1>docs/);
  });

  test("falls back to the nearest [slug]", async () => {
    assert.match(await text("/a/b/c"), /<p>a\/b\/c<\/p>/);
    assert.match(await text("/article/x/y"), /<p>x\/y<\/p>/);
  });

  test("decodes and escapes slugs", async () => {
    const html = await text("/caf%C3%A9%20%3Cb%3E");
    assert.match(html, /<p>café &lt;b&gt;<\/p>/);
    assert.match(html, /<title>Slug café &lt;b&gt;<\/title>/);
  });

  test("allows dots in slugs, but not for known file types", async () => {
    assert.match(await text("/v1.2"), /<p>v1\.2<\/p>/);
    assert.equal((await get("/favicon.ico")).status, 404);
  });

  test("takes any length of path, quickly", async () => {
    const name = "x".repeat(300); // Longer than a file name can be
    assert.match(await text(`/article/${name}`), new RegExp(`<p>${name}</p>`));

    for (const part of ["/a", "/docs%2F..", "/..%2F.."]) {
      const start = performance.now();
      assert.equal((await get(part.repeat(14000 / part.length))).status, 200);
      assert.ok(performance.now() - start < 500, part);
    }
  });

  test("does not serve the [slug] file itself unfilled", async () => {
    assert.match(await text("/[slug]"), /<p>\[slug\]<\/p>/);
  });

  test("does not treat a slug as template source", async () => {
    const slug = "{{route.path}}<!-- @template inner -->%title%";
    const html = await text(`/${encodeURIComponent(slug)}`);
    assert.match(html, /<p>{{route\.path}}&lt;!-- @template inner/);
    assert.doesNotMatch(html, /<i>inner/);
  });

  test("redirects .html to the clean URL, on the same host", async () => {
    const location = async (url) => {
      const response = await get(url);
      assert.equal(response.status, 308);
      return response.headers.get("location");
    };
    assert.equal(await location("/index.html"), "/");
    assert.equal(await location("/docs/index.html?a=1"), "/docs?a=1");
    assert.equal(await location("//evil.example/x.html"), "/evil.example/x");
  });

  test("fills in the base path", async () => {
    const based = createApp(root, { base: "/sub/" });
    const response = await based(new Request("http://localhost/base"));
    assert.match(await response.text(), /<main>\/sub\/ base\s*<\/main>/);
    assert.match(await text("/base"), /<main>\/ base/);
  });

  test("rejects methods other than GET and HEAD", async () => {
    const response = await get("/", { method: "POST" });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET, HEAD");
  });

  test("answers HEAD without a body", async () => {
    const response = await get("/", { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.equal(response.body, null);
  });

  test("exposes the route to scripts without leaking server paths", async () => {
    const html = await text("/article/x?q=1");
    const json = html.match(/window\.route = (.*)<\/script>/)[1];
    assert.deepEqual(JSON.parse(json), {
      url: "article/x",
      path: "article/[slug].html",
      slug: "x",
      query: { q: "1" },
      data: { article: { slug: "x" } },
    });
  });
});

describe("templates", () => {
  test("nest, repeat and share a line", async () => {
    const html = await text("/templates-page");
    assert.equal(html.match(/<i>inner<\/i>/g).length, 2);
    assert.match(html, /<header>templates-page\.html<\/header>/);
  });

  for (const [url, reason] of [
    ["/circular", /Circular @template/],
    ["/missing-template", /ENOENT.*nope\.html/],
    ["/unbalanced", /Unbalanced section: {{#a}}/],
  ]) {
    test(`${url} fails loudly`, async () => {
      const log = await logged(async () => {
        assert.equal((await get(url)).status, 500);
      });
      assert.match(log, reason);
    });
  }
});

describe("edits", () => {
  test("show on the next request, wherever they are", () =>
    withCopy(async (dir) => {
      const edited = createApp(dir);
      const load = async () =>
        (await edited(new Request("http://localhost/edited"))).text();
      const edit = (file, html) => writeFile(path.join(dir, file), html);

      assert.match(await load(), /<p>edited<\/p>/);
      await edit("templates/part.html", "part 1");
      await edit("routes/edited.html", "page 1 <!-- @template part -->");
      assert.match(await load(), /<main>page 1 part 1<\/main>/);
      await edit("templates/part.html", "part 2");
      assert.match(await load(), /<main>page 1 part 2<\/main>/);
      await edit("layout.html", "<body>%body%</body>");
      assert.match(await load(), /<body>page 1 part 2<\/body>/);
      await edit("routes/edited.html", "{{#a}}");
      await logged(async () => assert.match(await load(), /500/));
      await edit("routes/edited.html", "fixed");
      assert.match(await load(), /fixed/);
      await rm(path.join(dir, "routes/edited.html"));
      assert.match(await load(), /<p>edited<\/p>/);
    }));

  test("show even if the size and date stay the same", () =>
    withCopy(async (dir) => {
      const edited = createApp(dir);
      const file = path.join(dir, "routes/index.html");
      for (const html of ["one", "two"]) {
        await writeFile(file, html);
        await utimes(file, 1, 1);
        const response = await edited(new Request("http://localhost/"));
        assert.match(await response.text(), new RegExp(html));
      }
    }));
});

describe("rendering", () => {
  let html;
  const byId = (id) => html.match(new RegExp(`<p id="${id}">([^]*?)</p>`))[1];
  before(async () => (html = await text("/render")));

  test("interpolates several keys on one line", () => {
    assert.equal(byId("pair"), "A B");
  });
  test("escapes by default", () => {
    const escaped =
      "&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt;&lt;/script&gt;";
    assert.equal(byId("escaped"), escaped);
    assert.ok(html.includes(`<title>${escaped}</title>`));
  });
  test("offers raw output explicitly", () => {
    assert.match(byId("raw"), /^<img src="x"/);
  });
  test("resolves indexed paths", () => assert.equal(byId("path"), "two"));
  test("renders missing and inherited keys as nothing", () => {
    assert.equal(byId("missing"), "[]");
  });
  test("repeats sections, with outer data in scope", () => {
    assert.equal(byId("each"), "<b>one/A</b><b>two/A</b>");
    assert.equal(byId("scalars"), "0,1,");
  });
  test("renders inverted sections when empty", () => {
    assert.equal(byId("empty"), "none");
  });
  test("does not re-render data", () => {
    assert.equal(byId("literal"), "{{ d.a }} %title%");
    assert.equal(byId("dollar"), "$&amp; $1 $$");
  });
  test("leaves scripts alone", () => {
    assert.match(html, /const untouched = "{{ d\.a }} %slug%";/);
  });
  test("cannot be broken out of via window.route", () => {
    const json = html.match(/window\.route = (.*)<\/script>/)[1];
    assert.doesNotMatch(json, /</);
    assert.match(JSON.parse(json).data.d.html, /<\/script>$/);
  });
});

test("a parsed template renders like its source, and nests", () => {
  const source = "{{#a}}<{{#a}}{{ . }}{{/a}}>{{/a}}{{^b}}{{ c.d }}%slug%{{/b}}";
  const data = { a: [{ a: [1, 2] }, { a: 3 }], c: { d: "&" } };
  const tokens = { slug: "s" };
  assert.equal(render(source, data, tokens), "<12><3>&amp;s");
  assert.equal(render(parse(source), data, tokens), "<12><3>&amp;s");
  assert.throws(() => parse("{{#a}}{{#b}}{{/a}}{{/b}}"), /Unbalanced section/);
  assert.throws(() => parse("{{/a}}"), /Unbalanced section: {{\/a}}/);
});

describe("data", () => {
  test("is what JSON makes of it", async () => {
    const html = await text("/json?q=outer");
    assert.match(html, /<p>1970-01-01T00:00:00\.000Z\|outer\|\|<\/p>/);
    assert.match(html, /"d":{"date":"1970.*"point":{"x":1},"nan":null}/);
  });

  test("may come from a web Response", async () => {
    assert.match(await text("/response"), /<p>&lt;b&gt;<\/p>/);
  });

  test("marked server stays out of window.route", async () => {
    const html = await text("/server-data?q=1");
    const json = html.match(/window\.route = (.*)<\/script>/)[1];
    assert.deepEqual(JSON.parse(json).data, { search: { q: "1" } });
    assert.match(html, /<p>hidden<\/p>/);
  });

  test("receives the slug and the page's query", async () => {
    assert.match(await text("/article/a%20b"), /<p>a b<\/p>/);
    assert.match(await text("/search?q=%3Ci%3E"), /<p>&lt;i&gt;\|&lt;i&gt;</);
  });

  test("receives the page's headers", async () => {
    const headers = { cookie: "drew" };
    assert.match(await text("/account", { headers }), /<p>drew<\/p>/);
  });

  test("can redirect the page", async () => {
    const response = await get("/account");
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/login");
  });

  test("passes its failures on to the page", async () => {
    const response = await get("/article/nope");
    assert.equal(response.status, 404);
    assert.match(
      await response.text(),
      /<title>Oops[^]*<h1>404 Not Found<\/h1>/
    );
  });
});

describe("endpoints", () => {
  test("receive a parsed query and slug", async () => {
    assert.deepEqual(await (await get("/search.json?q=1&r=2")).json(), {
      q: "1",
      r: "2",
    });
    assert.deepEqual(await (await get("/article/x.json")).json(), {
      slug: "x",
    });
  });

  test("receive a web Request with a body", async () => {
    const body = JSON.stringify({ a: 1 });
    const response = await get("/things.json", { method: "POST", body });
    assert.equal(response.status, 201);
    assert.match(response.headers.get("content-type"), /^application\/json/);
    assert.deepEqual(await response.json(), { a: 1 });
  });

  test("may return a web Response or an empty status", async () => {
    assert.equal(await text("/things.json"), "raw");
    const response = await get("/things.json", { method: "DELETE" });
    assert.equal(response.status, 204);
  });

  test("answer HEAD with GET", async () => {
    const response = await get("/things.json", { method: "HEAD" });
    assert.equal(response.headers.get("x-raw"), "yes");
    assert.equal(response.body, null);
  });

  test("fail on a reply that cannot be sent", async () => {
    const log = await logged(async () => {
      for (const reply of ["status=99", "header=a%0Ab"]) {
        assert.equal((await get(`/reply.json?${reply}`)).status, 500);
      }
      const init = { method: "PUT" };
      assert.equal((await get("/reply.json", init)).status, 500);
    });
    assert.match(log, /GET \/reply\.json returned 99/);
    assert.match(log, /PUT \/reply\.json returned 0/);
  });

  test("may set a content type", async () => {
    const response = await get("/reply.json?content-type=a/b");
    assert.equal(response.headers.get("content-type"), "a/b");
  });

  test("report 404 and 405 as JSON", async () => {
    const missing = await get("/nope.json");
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "Not Found" });

    const wrong = await get("/things.json", { method: "PUT" });
    assert.equal(wrong.status, 405);
    assert.equal(wrong.headers.get("allow"), "GET, POST, DELETE");
  });

  test("log errors without exposing them", async () => {
    const log = await logged(async () => {
      for (const url of ["/broken.json", "/broken"]) {
        const response = await get(url);
        assert.equal(response.status, 500);
        assert.doesNotMatch(await response.text(), /secret/);
      }
      await get("/broken.json", { method: "POST" });
    });
    assert.match(log, /secret detail/);
    assert.match(log, /POST \/broken\.json returned nothing/);
  });
});

describe("static files", () => {
  test("are served with a type and revalidated", async () => {
    const response = await get("/assets/style.css");
    assert.equal(
      response.headers.get("content-type"),
      "text/css; charset=utf-8"
    );
    assert.equal(await response.text(), "body { color: red; }\n");

    const headers = { "If-None-Match": response.headers.get("etag") };
    assert.equal((await get("/assets/style.css", { headers })).status, 304);
  });

  test("send the part a Range asks for", async () => {
    const range = async (Range, init) => {
      const headers = { Range, ...init?.headers };
      const response = await get("/assets/style.css", { ...init, headers });
      const sent = await response.text();
      return [response.status, response.headers.get("content-range"), sent];
    };
    const whole = [200, null, "body { color: red; }\n"];
    const all = [206, "bytes 0-20/21", whole[2]];

    assert.deepEqual(await range("bytes=0-3"), [206, "bytes 0-3/21", "body"]);
    assert.deepEqual(await range("bytes=-2"), [206, "bytes 19-20/21", "}\n"]);
    for (const past of ["bytes=0-", "bytes=0-99", "bytes=-99"]) {
      assert.deepEqual(await range(past), all, past);
    }
    for (const none of ["bytes=21-", "bytes=-0", "bytes=3-1"]) {
      assert.deepEqual((await range(none)).slice(0, 2), [416, "bytes */21"]);
    }
    // More than one range, another unit, or nonsense: the whole file will do.
    for (const other of ["bytes=0-1,3-4", "lines=0-1", "bytes=-", "x"]) {
      assert.deepEqual(await range(other), whole, other);
    }
    // The file may have changed since the client saw part of it.
    const headers = { "If-Range": '"old"' };
    assert.deepEqual(await range("bytes=0-3", { headers }), whole);
    const head = await range("bytes=0-3", { method: "HEAD" });
    assert.deepEqual(head, [200, null, ""]);
  });

  for (const url of [
    "/assets",
    "/assets/",
    "/assets/nope.css",
    "/assets/..%2Flayout.html",
    "/assets/..%2F..%2Fsimp.test.js",
    "/assets/%00",
    "/assets%2F..%2F..%2Fsimp.test.js",
    "/routes/index.json.js",
  ]) {
    test(`${url} is not found`, async () => {
      assert.equal((await get(url)).status, 404);
    });
  }

  test("a malformed URL is a bad request", async () => {
    assert.equal((await get("/%E0%A4%A")).status, 400);
  });
});

describe("replies that say s-maxage", () => {
  test("are sent again until they are too old", async () => {
    for (const url of ["/kept.json?q=a", "/kept?q=a", "/kept.json?web=1"]) {
      const first = await text(url);
      assert.equal(await text(url), first, url);
      await setTimeout(1100);
      assert.notEqual(await text(url), first, url);
    }
    assert.match(await text("/kept?q=b"), /<p>b \d+<\/p>/);
  });

  test("do not make a page older than its data may be", async () => {
    const data = await text("/kept.json?q=age");
    await setTimeout(600);
    const page = await text("/kept?q=age");
    assert.match(page, new RegExp(`<p>age ${JSON.parse(data).count}</p>`));
    await setTimeout(600);
    assert.notEqual(await text("/kept?q=age"), page);
  });

  test("are not kept if they may differ between visitors", async () => {
    for (const as of ["plain", "private", "cookie", "vary"]) {
      const url = `/kept.json?as=${as}`;
      assert.notEqual(await text(url), await text(url), as);
    }
    // One piece of data that is not marked keeps the whole page out.
    assert.notEqual(await text("/kept-mixed"), await text("/kept-mixed"));
    const init = { method: "POST" };
    const post = await text("/kept.json", init);
    assert.notEqual(await text("/kept.json", init), post);
  });

  test("still show an edit at once", () =>
    withCopy(async (dir) => {
      const edited = createApp(dir);
      const load = async (url) =>
        (await edited(new Request(`http://localhost${url}`))).text();
      const count = (html) => html.match(/ (\d+)</)[1];

      const before = await load("/kept");
      const html = "<!-- @data kept /kept.json --> {{ kept.count }}<";
      await writeFile(path.join(dir, "routes/kept.html"), html);
      const after = await load("/kept");
      assert.notEqual(after, before);
      assert.equal(count(after), count(before));

      // A page without data is kept too. A better match takes its place.
      assert.match(await load("/docs/new"), /<p>docs\/new<\/p>/);
      await cp(
        path.join(dir, "routes/index.html"),
        path.join(dir, "routes/docs/new.html")
      );
      assert.match(await load("/docs/new"), /<h1>home/);
    }));

  test("make room for new ones", async () => {
    const small = createApp(root, { maxKept: 1000 });
    const load = async (url) =>
      (await small(new Request(`http://localhost${url}`))).text();
    const first = await load("/kept.json?q=first");
    assert.equal(await load("/kept.json?q=first"), first);
    for (let i = 0; i < 100; i++) await load(`/kept.json?q=${i}`);
    assert.notEqual(await load("/kept.json?q=first"), first);
  });
});

test("the demo app renders", async () => {
  const demo = createApp(path.join(import.meta.dirname, ".."));
  const page = async (url) => {
    const response = await demo(new Request(`http://localhost${url}`));
    return [response.status, await response.text()];
  };
  const [status, home] = await page("/");
  assert.equal(status, 200);
  assert.match(home, /<img[^>]+src="assets\/chili\.svg"/);
  assert.match((await page("/article/hello-world"))[1], /<title>Hello, world!/);
  assert.equal((await page("/article/nope"))[0], 404);
});

test("the greeting example rejects bad input", async () => {
  const demo = createApp(path.join(import.meta.dirname, ".."));
  const greet = (body) =>
    demo(new Request("http://localhost/greet.json", { method: "POST", body }));

  const response = await greet('{"name":" Bo "}');
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { greeting: "Hello, Bo!" });
  for (const body of ["not json", "null", "{}", '{"name":" "}']) {
    assert.equal((await greet(body)).status, 422, body);
  }
});
