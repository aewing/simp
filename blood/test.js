import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createApp } from "../simp.js";
import { withCopy } from "../test/helpers.js";
import { serve } from "./serve.js";

// First, everything that is asked of the server that simp comes with.
process.env.SERVER = "../blood/serve.js";
await import("../test/serve.test.js");

describe("simp-front", () => {
  let server, port, origin;
  let calls = 0;

  async function app(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/echo") return new Response(await request.arrayBuffer());
    if (pathname === "/slow") await setTimeout(50);
    return new Response(`${request.method} ${pathname}`);
  }
  // Says which call it is, and that it may be sent again.
  app.answer = async ({ method, url, toWeb }) => {
    if (!url.pathname.startsWith("/kept")) return app(toWeb());
    const body = `call ${++calls}`;
    const status = Number(url.searchParams.get("status") ?? 200);
    const lasts = Number(url.searchParams.get("lasts") ?? 60_000);
    const headers = [["Content-Type", "text/plain"]];
    return { status, headers, body, method, expires: Date.now() + lasts };
  };

  before(async () => {
    server = await serve(app, 0, "127.0.0.1");
    ({ port } = server.address());
    origin = `http://127.0.0.1:${port}`;
  });
  after(() => server.close());

  const text = async (url, init) => (await fetch(origin + url, init)).text();
  async function raw(...parts) {
    const socket = net.connect(port, "127.0.0.1");
    socket.on("error", () => {});
    for (const part of parts) {
      socket.write(part);
      await setTimeout(20);
    }
    let response = "";
    for await (const chunk of socket) response += chunk.toString("latin1");
    return response;
  }

  test("answers each client with its own response", async () => {
    const urls = Array.from({ length: 300 }, (_, i) => `/${i}`);
    const answers = await Promise.all(urls.map((url) => text(url)));
    assert.deepEqual(
      answers,
      urls.map((url) => `GET ${url}`)
    );
  });

  test("answers in the order it was asked", async () => {
    const ask = (url) => `GET ${url} HTTP/1.1\r\nHost: x\r\n\r\n`;
    const last = ask("/c").replace("\r\n\r\n", "\r\nConnection: close\r\n\r\n");
    const all = await raw(ask("/slow") + ask("/kept") + ask("/b") + last);
    assert.deepEqual(all.match(/GET \/\w+|call/g), [
      "GET /slow",
      "call",
      "GET /b",
      "GET /c",
    ]);
  });

  test("takes uploads, whole or in chunks, up to 16 MB", async () => {
    const body = Buffer.alloc(3_000_000, "simp");
    const chunks = [body.subarray(0, 7), body.subarray(7)];
    for (const upload of [body, ReadableStream.from(chunks)]) {
      const init = { method: "POST", body: upload, duplex: "half" };
      assert.equal(await text("/echo", init), body.toString());
    }
    const head = "POST /echo HTTP/1.1\r\nHost: x\r\nConnection: close\r\n";
    const size = (size) => `Content-Length: ${size}\r\n`;
    assert.match(
      await raw(`${head}${size(2 ** 24 + 1)}\r\n`),
      /^HTTP\/1.1 413/
    );
    assert.match(
      await raw(`${head}${size(2)}Expect: 100-continue\r\n\r\n`, "hi"),
      /^HTTP\/1.1 100 Continue\r\n\r\nHTTP\/1.1 200 OK[^]*\r\nhi\r\n/
    );
  });

  test("streams to a client too old for chunks", async () => {
    const all = await raw(
      "GET /old HTTP/1.0\r\nConnection: keep-alive\r\n\r\n"
    );
    assert.match(all, /^HTTP\/1.1 200 OK\r\n[^]*\r\n\r\nGET \/old$/);
    assert.match(all, /\r\nConnection: close\r\n/);
    assert.doesNotMatch(all, /chunked/i);
  });

  test("refuses what is not HTTP, or is too much of it", async () => {
    for (const [message, status] of [
      ["hello\r\n\r\n", 400],
      ["GET / HTTP/1.1\r\n\r\n", 400],
      ["GET / HTTP/1.1\r\nHost: x\r\nHost: y\r\n\r\n", 400],
      ["BREW / HTTP/1.1\r\nHost: x\r\n\r\n", 501],
      [`GET / HTTP/1.1\r\nHost: x\r\nA: ${"a".repeat(20_000)}\r\n\r\n`, 431],
      [
        "POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 1\r\n" +
          "Transfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
        400,
      ],
    ]) {
      assert.match(await raw(message), new RegExp(`^HTTP/1.1 ${status} `));
    }
  });

  test("hangs up on a client it refused, even if it keeps sending", async () => {
    const socket = net.connect({
      port,
      host: "127.0.0.1",
      allowHalfOpen: true,
    });
    socket.on("error", () => {}).resume();
    socket.write("hello\r\n\r\n");
    const more = setInterval(() => socket.write("more"), 100);
    const isClosed = new Promise((resolve) =>
      socket.on("close", () => resolve(true))
    );
    const tooLong = setTimeout(8000, false, { ref: false });
    const wasClosed = await Promise.race([isClosed, tooLong]);
    clearInterval(more);
    assert.ok(wasClosed);
  });

  test("does not take a port that does not exist", async () => {
    for (const port of [99999, -1, "http"]) {
      await assert.rejects(serve(app, port, "127.0.0.1"), RangeError);
    }
  });

  describe("sends a reply again", () => {
    test("for as long as it says, and no longer than a second", async () => {
      const first = await text("/kept");
      assert.equal(await text("/kept"), first);
      const soon = await text("/kept?lasts=100");
      assert.equal(await text("/kept?lasts=100"), soon);
      await setTimeout(200);
      assert.notEqual(await text("/kept?lasts=100"), soon);
      assert.equal(await text("/kept"), first);
      await setTimeout(1000);
      assert.notEqual(await text("/kept"), first);
    });

    test("only for the same address, host and encoding", async () => {
      const ask = async (target, host, encoding) => {
        const head = `GET ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: close`;
        const all = await raw(
          `${head}\r\nAccept-Encoding: ${encoding}\r\nX-Any: ${calls}\r\n\r\n`
        );
        return all.match(/call \d+/)[0];
      };
      const first = await ask("/kept?a", "x", "br");
      assert.equal(await ask("/kept?a", "x", "br"), first);
      assert.notEqual(await ask("/kept?b", "x", "br"), first);
      assert.notEqual(await ask("/kept?a", "y", "br"), first);
      assert.notEqual(await ask("/kept?a", "x", "gzip"), first);
    });

    test("to HEAD without the body, but never to POST", async () => {
      const first = await text("/kept?head");
      const before = calls;
      const head = await fetch(`${origin}/kept?head`, { method: "HEAD" });
      assert.equal(head.headers.get("Content-Length"), String(first.length));
      assert.equal(await head.text(), "");
      assert.equal(calls, before);
      const posted = await text("/kept?head", { method: "POST" });
      assert.notEqual(posted, first);
      assert.equal(await text("/kept?head"), first);
    });

    test("unless it is an error", async () => {
      const url = "/kept?status=404";
      assert.notEqual(await text(url), await text(url));
    });
  });

  test("shows a change to a page within a second", () =>
    withCopy(async (dir) => {
      const site = await serve(createApp(dir), 0, "127.0.0.1");
      const url = `http://127.0.0.1:${site.address().port}/about`;
      const read = async () => (await fetch(url)).text();
      await writeFile(path.join(dir, "routes/about.html"), "before");
      assert.match(await read(), /before/);
      await writeFile(path.join(dir, "routes/about.html"), "after");
      await setTimeout(1100);
      assert.match(await read(), /after/);
      site.close();
    }));

  test("stops when the process that started it is killed", async () => {
    const script = `
      import { serve } from ${JSON.stringify(import.meta.resolve("./serve.js"))};
      const server = await serve(() => new Response("ok"), 0, "127.0.0.1");
      console.log(server.address().port);`;
    const args = process.versions.bun
      ? ["-e", script]
      : ["--input-type=module", "-e", script];
    const child = spawn(process.execPath, args);
    const [line] = await once(child.stdout, "data");
    const url = `http://127.0.0.1:${Number(line)}`;
    assert.equal(await (await fetch(url)).text(), "ok");
    child.kill("SIGKILL");
    await once(child, "exit");
    await setTimeout(200);
    await assert.rejects(fetch(url));
  });
});
