import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { after, before, describe, mock, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createApp, serve } from "../simp.js";

const root = path.join(import.meta.dirname, "fixture");
const app = createApp(root);
const get = (url, init) => app(new Request(`http://localhost${url}`, init));
const text = async (url, init) => (await get(url, init)).text();

/** Run fn with console.error captured, returning what was logged. */
async function logged(fn) {
  const error = mock.method(console, "error", () => {});
  try {
    await fn();
    return error.mock.calls.map((call) => call.arguments.join(" ")).join("\n");
  } finally {
    error.mock.restore();
  }
}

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

describe("data", () => {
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

describe("server", () => {
  let server, port;
  before(async () => {
    server = await serve(app, 0, "127.0.0.1");
    ({ port } = server.address());
  });
  after(() => server.close());

  /** Send raw bytes, so nothing normalises the URL on the way. */
  async function raw(message) {
    const socket = net.connect(port, "127.0.0.1");
    // Not end(): Node drops the response if the client half-closes first.
    socket.write(message);
    let response = "";
    for await (const chunk of socket) response += chunk;
    return response;
  }
  const rawGet = (target) =>
    raw(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);

  test("round-trips a request body", async () => {
    const response = await fetch(`http://127.0.0.1:${port}/things.json`, {
      method: "POST",
      body: '{"a":1}',
    });
    assert.deepEqual(await response.json(), { a: 1 });
  });

  test("sends every Set-Cookie header", async () => {
    const response = await fetch(`http://127.0.0.1:${port}/cookies.json`);
    assert.deepEqual(response.headers.getSetCookie(), ["a=1", "b=2"]);
  });

  test("does not serve files outside public directories", async () => {
    for (const [target, status] of [
      ["/assets/../simp.js", 404],
      ["/assets/../../simp.test.js", 404],
      ["/assets/%2e%2e/%2e%2e/simp.test.js", 404],
      ["/assets/..%2f..%2fsimp.test.js", 404],
      ["/assets/../layout.html", 308],
    ]) {
      const response = await rawGet(target);
      assert.ok(response.startsWith(`HTTP/1.1 ${status}`), target + response);
      assert.doesNotMatch(response, /%body%|node:assert/);
    }
  });

  test("survives malformed and abandoned requests", async () => {
    assert.match(await rawGet("http://evil.example/"), /^HTTP\/1\.1 400/);
    assert.match(await rawGet("//evil.example/x"), /^HTTP\/1\.1 200/);
    assert.match(
      await raw("GET / HTTP/1.1\r\nHost: a b\r\nConnection: close\r\n\r\n"),
      /^HTTP\/1\.1 400/
    );
    const request = http.request({
      port,
      host: "127.0.0.1",
      method: "POST",
      path: "/things.json",
      headers: { "Content-Length": 100 },
    });
    request.on("error", () => {});
    request.write("{");
    await logged(async () => {
      await setTimeout(50);
      request.destroy();
      await setTimeout(50);
    });
    assert.match(await rawGet("/"), /^HTTP\/1\.1 200/);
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
