/**
 * An experiment: serve an app through simp-front, a native server written in
 * Blood. It owns the sockets and HTTP, sends finished pages again by itself, and
 * passes every other request on to here. front.blood describes the messages.
 */
import { spawn } from "node:child_process";
import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { validateHeaderName, validateHeaderValue } from "node:http";
import path from "node:path";
import { getSystemErrorName } from "node:util";
import { compress, toUrl } from "../serve.js";

const BINARY = path.join(import.meta.dirname, "simp-front");
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const HEADER = 24; // Six 32-bit numbers
const MORE = 2 ** 32 - 1;
const BROKEN = 1;
const MORE_PLEASE = 8;
const GONE = 9;
const MAX_AHEAD = 2 ** 16; // How much of a stream to send before it is asked for
const MAX_KEEP = 1000; // Milliseconds, so that a change to a file shows

// simp-front writes these itself.
const OWN = /^(connection|content-length|date|keep-alive|transfer-encoding)$/i;

/** Like serve() in ../serve.js, but it needs simp-front to have been built. */
export async function serve(app, port = 0, host = "") {
  if (!(port >= 0 && port < 65536)) throw new RangeError(`Bad port: ${port}`);
  const answer = app.answer ?? (({ toWeb }) => app(toWeb()));
  const address = host && (await lookup(host)).address;
  const front = spawn(BINARY, {
    env: { PORT: port, HOST: address },
    stdio: ["ignore", "pipe", "inherit", "pipe"],
  });
  let isOpen = true;
  const [line] = await Promise.race([
    once(front.stdout, "data"),
    once(front, "exit").then(() => []),
  ]).catch((cause) => {
    const message = "simp-front cannot start. Is it built? See blood/README.md";
    throw new Error(message, { cause });
  });
  const listening = Number(line);
  if (!(listening > 0)) {
    const code = listening ? getSystemErrorName(listening) : "it stopped";
    throw Object.assign(new Error(`simp-front cannot listen: ${code}`), {
      code,
    });
  }

  // It stops when this connection closes, however this process ends.
  const link = front.stdio[3];
  link.on("error", () => {});
  front.on("exit", (code, signal) => {
    if (isOpen) throw new Error(`simp-front stopped: ${signal ?? code}`);
  });
  connect(link, answer);
  return {
    address: () => ({ address: address || "::", port: listening }),
    close() {
      isOpen = false;
      link.destroy();
    },
  };
}

function connect(link, answer) {
  const streams = new Map();
  let chunks = [];
  let size = 0;
  let wanted = HEADER;

  link.on("data", (chunk) => {
    chunks.push(chunk);
    size += chunk.length;
    if (size < wanted) return;
    let data = chunks.length === 1 ? chunk : Buffer.concat(chunks);
    while (data.length >= HEADER) {
      wanted = data.readUInt32LE(0);
      if (data.length < wanted) break;
      receive(data.subarray(0, wanted));
      data = data.subarray(wanted);
      wanted = HEADER;
    }
    chunks = [data];
    size = data.length;
  });

  function receive(message) {
    const [slot, gen, kind, target, headers] = [4, 8, 12, 16, 20].map((at) =>
      message.readUInt32LE(at)
    );
    const client = `${slot} ${gen}`;
    if (kind === MORE_PLEASE || kind === GONE) {
      return streams.get(client)?.(kind === GONE);
    }
    const lines = HEADER + target;
    const request = {
      method: METHODS[kind],
      target: message.latin1Slice(HEADER, lines),
      headers: parseHeaders(message.latin1Slice(lines, lines + headers)),
      body: message.subarray(lines + headers),
    };
    respond({ slot, gen, client }, request);
  }

  async function respond(to, { method, target, headers, body }) {
    const url = toUrl(target, headers.host);
    if (!url) {
      const type = "Content-Type: text/plain\r\n";
      return send(to, 400, 0, type, "Bad Request");
    }
    const hasBody = method !== "GET" && method !== "HEAD";
    const init = { method, headers, body: hasBody ? body : null };
    const toWeb = () => new Request(url, init);
    try {
      const reply = await answer({ method, url, headers, toWeb });
      const sent = await compress(reply, headers["accept-encoding"]);
      const { expires = 0, status } = reply;
      const age = method === "GET" && status === 200 ? expires - Date.now() : 0;
      const keep = Math.max(Math.min(age, MAX_KEEP), 0);
      await sendReply(to, sent, method === "HEAD", keep);
    } catch (error) {
      console.error(method, url.href, error);
      send(to, 0, BROKEN);
    }
  }

  async function sendReply(to, { status, headers, body }, isHead, keep) {
    let lines = "";
    for (const [name, value] of headers) {
      validateHeaderName(name);
      validateHeaderValue(name, value);
      if (!OWN.test(name)) lines += `${name}: ${value}\r\n`;
    }
    const isStream = body instanceof ReadableStream;
    const isBlob = body instanceof Blob;
    const length = isStream
      ? new Headers(headers).get("Content-Length")
      : isBlob
        ? body.size
        : Buffer.byteLength(body ?? "");
    if (length !== null && (isHead ? body : isStream || isBlob)) {
      lines += `Content-Length: ${length}\r\n`;
    }
    if (isHead && isStream) body.cancel().catch(() => {});
    if (isHead) return send(to, status, 0, lines);
    if (!isStream && !isBlob) return send(to, status, keep, lines, body ?? "");
    await sendStream(to, status, lines, isBlob ? body.stream() : body);
  }

  /** Send a stream only as fast as the client takes it. */
  async function sendStream(to, status, lines, stream) {
    const reader = stream.getReader();
    let ahead = 0;
    let isGone = false;
    let resume = () => {};
    streams.set(to.client, (gone) => {
      ahead = 0;
      isGone ||= gone;
      if (gone) reader.cancel().catch(() => {});
      resume();
    });
    try {
      send(to, status, MORE, lines);
      for (let part; !(part = await reader.read()).done;) {
        send(to, 0, MORE, "", part.value);
        ahead += HEADER + part.value.length;
        if (ahead < MAX_AHEAD || isGone) continue;
        await new Promise((resolve) => (resume = resolve));
      }
      send(to, 0, 0);
    } finally {
      streams.delete(to.client);
    }
  }

  /** Messages sent in the same turn leave in one write. */
  function send({ slot, gen }, status, keep, headers = "", body = "") {
    if (!link.writableCorked) {
      link.cork();
      setImmediate(() => link.uncork());
    }
    const start = HEADER + headers.length;
    const message = Buffer.allocUnsafe(start);
    const numbers = [start + Buffer.byteLength(body), slot, gen, status, keep];
    let at = 0;
    for (const number of [...numbers, headers.length]) {
      at = message.writeUInt32LE(number, at);
    }
    message.latin1Write(headers, HEADER);
    link.write(message);
    if (body.length) link.write(body);
  }
}

function parseHeaders(text) {
  const headers = { __proto__: null };
  for (const line of text.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 1) continue;
    const name = line.slice(0, colon).toLowerCase();
    const value = line.slice(colon + 1).trim();
    const joint = name === "cookie" ? "; " : ", ";
    headers[name] = name in headers ? headers[name] + joint + value : value;
  }
  return headers;
}
