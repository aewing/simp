import { once } from "node:events";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { gzip, gzipSync } from "node:zlib";

const TEXT = /^text\/|json|javascript|xml|wasm/;
const ACCEPTS_GZIP = /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i;
const MIN_GZIP = 500; // Shorter text barely shrinks.
const MAX_GZIP_SYNC = 2 ** 16; // A thread is quicker only for longer text.
const gzipInThread = promisify(gzip);

/** Serve an app over HTTP. Resolves with the server once it is listening. */
export async function serve(app, port = 0, host) {
  // An app from createApp can answer without web objects. Any other function
  // from a Request to a Response will do too.
  const answer = app.answer ?? (({ toWeb }) => app(toWeb()));
  return globalThis.Bun
    ? serveBun(answer, port, host)
    : serveNode(answer, port, host);
}

async function serveNode(answer, port, host) {
  const server = createServer(async (req, res) => {
    const { method, headers } = req;
    const url = toUrl(req.url, headers.host);
    if (!url) return res.writeHead(400).end("Bad Request");
    const toWeb = () => {
      const hasBody = method !== "GET" && method !== "HEAD";
      const body = hasBody ? Readable.toWeb(req) : null;
      return new Request(url, { method, headers, body, duplex: "half" });
    };
    try {
      const reply = await answer({ method, url, headers, toWeb });
      await send(await compress(reply, headers["accept-encoding"]), res);
    } catch (error) {
      console.error(method, url.href, error);
      res.destroy();
    }
  });
  server.listen(port, host);
  await once(server, "listening");
  return server;
}

async function send({ status, headers, body }, res) {
  res.statusCode = status;
  for (const [name, value] of headers) res.appendHeader(name, value);
  const isHead = res.req.method === "HEAD";
  if (body instanceof Blob) {
    res.setHeader("Content-Length", body.size);
    body = body.stream();
  }
  if (!(body instanceof ReadableStream)) {
    // Node does not count a body that it will not send.
    if (isHead && body) {
      res.setHeader("Content-Length", Buffer.byteLength(body));
    }
    return res.end(body);
  }

  // Not pipeline(), which takes twice as long to send a web stream.
  const reader = body.getReader();
  let resume = () => {};
  const stop = () => {
    reader.cancel().catch(() => {});
    resume();
  };
  if (res.destroyed || isHead) stop();
  res.on("close", stop);
  res.on("drain", () => resume());
  for (let part; !(part = await reader.read()).done;) {
    if (res.write(part.value) || res.destroyed) continue;
    await new Promise((resolve) => (resume = resolve));
  }
  res.end();
}

function serveBun(answer, port, host) {
  const server = Bun.serve({
    port,
    hostname: host,
    development: false,
    reusePort: false, // Otherwise a second server could take the same port.
    idleTimeout: 255, // Seconds. The default cuts off endpoints after 10.
    async fetch(request) {
      const { method, headers } = request;
      // Bun gives only the path if the Host header is missing or malformed.
      const isWhole = URL.canParse(request.url);
      const url = isWhole
        ? new URL(request.url)
        : toUrl(request.url, headers.get("Host") ?? undefined);
      if (!url) return new Response("Bad Request", { status: 400 });
      const toWeb = () => (isWhole ? request : new Request(url, request));
      const reply = await answer({ method, url, headers, toWeb });
      const accepts = headers.get("Accept-Encoding") ?? undefined;
      const sent = await compress(reply, accepts);
      return sent instanceof Response ? sent : new Response(sent.body, sent);
    },
  });
  return { address: () => server.address, close: () => server.stop() };
}

export function toUrl(target, host = "localhost") {
  // Concatenate: new URL("//evil.example", base) would replace the host.
  const url = target.startsWith("/") && URL.parse(`http://${host}${target}`);
  return url && !url.username && !url.password ? url : null;
}

/**
 * Gzip a reply if it is text and the client accepts that. A Response made by a
 * handler is left as it is, so that a stream arrives as it is made.
 */
export async function compress(reply, accepts = "") {
  if (reply instanceof Response) return reply;
  const { status, body } = reply;
  const headers = [...reply.headers, ["Vary", "Accept-Encoding"]];
  const isWhole = body?.length >= MIN_GZIP && status !== 206;
  const isText = headers.some(
    ([name, value]) => /^content-type$/i.test(name) && TEXT.test(value)
  );
  if (!isWhole || !isText || !ACCEPTS_GZIP.test(accepts)) {
    return { status, headers, body };
  }
  headers.push(["Content-Encoding", "gzip"]);
  // Stored on the reply, because the app may send the same one again.
  reply.gzip ??=
    body.length < MAX_GZIP_SYNC ? gzipSync(body) : await gzipInThread(body);
  return { status, headers, body: reply.gzip };
}
