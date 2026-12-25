import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import { createApp } from "../simp.js";
import { logged, root, withCopy } from "./helpers.js";

// blood/serve.js has to pass the same tests.
const { serve } = await import(process.env.SERVER ?? "../serve.js");
const app = createApp(root);
const isBun = Boolean(process.versions.bun) && !process.env.SERVER;

/** Run fn with the URL of a server for an app, and its port. */
async function serving(app, fn) {
  const server = await serve(app, 0, "127.0.0.1");
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`, port);
  } finally {
    server.close();
  }
}

/** Send raw bytes, so nothing normalises the URL on the way. */
async function raw(port, message) {
  const socket = net.connect(port, "127.0.0.1");
  // Not end(): Node drops the response if the client half-closes first.
  socket.write(message);
  let response = "";
  for await (const chunk of socket) response += chunk;
  return response;
}

describe("a server", () => {
  let server, port, origin;
  before(async () => {
    server = await serve(app, 0, "127.0.0.1");
    ({ port } = server.address());
    origin = `http://127.0.0.1:${port}`;
  });
  after(() => server.close());

  const rawGet = (target) =>
    raw(port, `GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);

  test("round-trips a request body", async () => {
    const init = { method: "POST", body: '{"a":1}' };
    const response = await fetch(`${origin}/things.json`, init);
    assert.deepEqual(await response.json(), { a: 1 });
  });

  test("gives handlers a real Request", async () => {
    const response = await fetch(`${origin}/request.json`, {
      method: "POST",
      headers: { "X-Test": "yes" },
      body: "body",
    });
    assert.deepEqual(await response.json(), {
      real: true,
      url: "/request.json",
      header: "yes",
      copy: ["POST", "yes", "body"],
      clone: "body",
      aborted: false,
    });
  });

  test("streams a body as it is made", async () => {
    const response = await fetch(`${origin}/stream.json`);
    const chunks = [];
    for await (const chunk of response.body) chunks.push(chunk);
    assert.ok(chunks.length > 1, `${chunks.length}`);
    assert.equal(Buffer.concat(chunks).toString(), "012");
  });

  test("sends every Set-Cookie header", async () => {
    const response = await fetch(`${origin}/cookies.json`);
    assert.deepEqual(response.headers.getSetCookie(), ["a=1", "b=2"]);
  });

  test("answers HEAD with the length of the body, but not the body", async () => {
    for (const url of ["/", "/article/x.json", "/assets/style.css"]) {
      const { length } = await (await fetch(origin + url)).text();
      const response = await fetch(origin + url, { method: "HEAD" });
      assert.equal(response.headers.get("content-length"), `${length}`, url);
      assert.equal(await response.text(), "");
    }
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
    // Bun answers this as itself, whatever host the target names.
    const full = isBun ? /^HTTP\/1\.1 200/ : /^HTTP\/1\.1 400/;
    assert.match(await rawGet("http://evil.example/"), full);
    assert.match(await rawGet("//evil.example/x"), /^HTTP\/1\.1 200/);
    const old = await raw(port, "GET /search.json?q=1 HTTP/1.0\r\n\r\n");
    assert.match(old, /^HTTP\/1\.1 200[^]*{"q":"1"}/);
    for (const host of ["a b", "a@b"]) {
      const headers = `Host: ${host}\r\nConnection: close`;
      const response = await raw(port, `GET / HTTP/1.1\r\n${headers}\r\n\r\n`);
      assert.match(response, /^HTTP\/1\.1 400/, host);
    }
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

  describe("gzips", () => {
    /** A response as sent, because fetch would hide the encoding. */
    const send = async (path, encoding, method = "GET", headers = {}) => {
      if (encoding) headers = { ...headers, "Accept-Encoding": encoding };
      const host = "127.0.0.1";
      const request = http.request({ port, host, path, headers, method });
      const [response] = await once(request.end(), "response");
      const body = Buffer.concat(await response.toArray());
      return { status: response.statusCode, headers: response.headers, body };
    };

    test("text, for clients that accept it", async () => {
      const page = `/${"long-slug".repeat(50)}`;
      for (const path of [page, "/reply.json"]) {
        const plain = await send(path);
        const small = await send(path, "gzip, deflate, br");
        assert.equal(plain.headers["content-encoding"], undefined);
        assert.equal(plain.headers.vary, "Accept-Encoding");
        assert.equal(small.headers["content-encoding"], "gzip");
        assert.equal(small.headers.vary, "Accept-Encoding");
        assert.equal(small.headers["content-length"], `${small.body.length}`);
        assert.ok(small.body.length < plain.body.length / 2);
        assert.deepEqual(gunzipSync(small.body), plain.body);

        const head = await send(path, "gzip", "HEAD");
        assert.equal(head.headers["content-encoding"], "gzip");
        assert.equal(head.body.length, 0);
      }
    });

    test("nothing for a client that refuses it", async () => {
      for (const [value, encoding] of [
        ["br", undefined],
        ["gzip;q=0", undefined],
        ["gzip; q=0.0, br", undefined],
        ["br;q=1.0, gzip;q=0.8, *;q=0.1", "gzip"],
      ]) {
        const { headers } = await send("/reply.json", value);
        assert.equal(headers["content-encoding"], encoding, value);
      }
    });

    test("nothing short, not text, partial, or made as a Response", async () => {
      const Range = "bytes=0-600";
      for (const [url, headers] of [
        ["/article/x.json"],
        ["/reply.json?content-type=image/png"],
        ["/stream.json"],
        ["/assets/style.css", { Range }],
      ]) {
        const response = await send(url, "gzip", "GET", headers);
        assert.equal(response.headers["content-encoding"], undefined, url);
      }
    });

    test("files, which still revalidate", () =>
      withCopy(async (dir) => {
        const css = "a { color: red }\n".repeat(10_000);
        await writeFile(path.join(dir, "assets/long.css"), css);
        await serving(createApp(dir), async (origin) => {
          const response = await fetch(`${origin}/assets/long.css`);
          assert.equal(response.headers.get("content-encoding"), "gzip");
          assert.equal(await response.text(), css);
          const headers = { "If-None-Match": response.headers.get("etag") };
          const again = await fetch(`${origin}/assets/long.css`, { headers });
          assert.equal(again.status, 304);
        });
      }));
  });
});

test("large files arrive whole, or in the part asked for", () =>
  withCopy(async (dir) => {
    const large = Buffer.alloc(3_000_000, "0123456789");
    await writeFile(path.join(dir, "assets/large.txt"), large);
    await serving(createApp(dir), async (origin) => {
      const url = `${origin}/assets/large.txt`;
      const response = await fetch(url);
      assert.equal(response.headers.get("content-length"), "3000000");
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), large);
      const headers = { Range: "bytes=2999995-" };
      const part = await fetch(url, { headers });
      assert.equal(part.status, 206);
      assert.equal(await part.text(), "56789");
      const head = await fetch(url, { method: "HEAD" });
      assert.equal(head.headers.get("content-length"), "3000000");
      assert.equal(await head.text(), "");
    });
  }));

test("any function from a Request to a Response can be served", () =>
  serving(
    async (request) => new Response(`${request.method} ${request.url}`),
    async (origin) => {
      const response = await fetch(`${origin}/a?b=%20c`, { method: "PUT" });
      assert.equal(await response.text(), `PUT ${origin}/a?b=%20c`);
    }
  ));

test("a long stream arrives whole and in order", async () => {
  // Node warns when listeners pile up on a response.
  const warnings = [];
  const warn = (warning) => warnings.push(warning.message);
  process.on("warning", warn);
  let count = 0;
  const pull = (controller) =>
    count < 200
      ? controller.enqueue(new Uint8Array(50_000).fill(count++))
      : controller.close();
  await serving(
    async () => new Response(new ReadableStream({ pull })),
    async (origin) => {
      const response = await fetch(origin);
      const bytes = new Uint8Array(await response.arrayBuffer());
      assert.equal(bytes.length, 200 * 50_000);
      assert.ok(bytes.every((byte, i) => byte === Math.floor(i / 50_000)));
    }
  );
  process.off("warning", warn);
  assert.deepEqual(warnings, []);
});

test("a client that leaves is forgotten quietly", async () => {
  for (const wait of [0, 50]) {
    let cancelled = 0;
    const slow = async () => {
      await setTimeout(wait);
      const pull = (controller) => controller.enqueue(new Uint8Array(9));
      const cancel = () => cancelled++;
      const body = new ReadableStream({ pull, cancel });
      return new Response(body);
    };
    await serving(slow, async (origin, port) => {
      const log = await logged(async () => {
        const socket = net.connect(port, "127.0.0.1");
        socket.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
        await setTimeout(20);
        socket.destroy();
        await setTimeout(150);
      });
      assert.equal(log, "");
      assert.equal(cancelled, 1, `after ${wait} ms`);
    });
  }
});

test("a response that cannot be sent is logged, and the server survives", async () => {
  const pull = (controller) => controller.error(new Error("stream failed"));
  for (const [make, reason] of [
    [() => new Response(new ReadableStream({ pull })), /stream failed/],
    [() => new Response("", { headers: { a: "\u0001" } }), /Invalid character/],
  ]) {
    await serving(
      async (request) =>
        request.url.endsWith("/ok") ? new Response("ok") : make(),
      async (origin) => {
        const log = await logged(async () => {
          const signal = AbortSignal.timeout(1000);
          const sent = fetch(origin, { signal }).then((r) => r.text());
          await sent.catch(() => {});
        });
        // Bun writes its own log, and does not check header values.
        if (!isBun) assert.match(log, reason);
        assert.equal(await (await fetch(`${origin}/ok`)).text(), "ok");
      }
    );
  }
});

test("a port that is taken is an error", () =>
  serving(app, async (origin, port) => {
    await assert.rejects(serve(app, port, "127.0.0.1"), { code: "EADDRINUSE" });
  }));
