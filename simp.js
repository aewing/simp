import { openAsBlob, readFileSync, statSync } from "node:fs";
import { STATUS_CODES } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { escapeHtml, parse, render, scriptJson } from "./assets/render.js";

export { serve } from "./serve.js";

const MIME = {
  __proto__: null,
  avif: "image/avif",
  css: "text/css; charset=utf-8",
  gif: "image/gif",
  html: "text/html; charset=utf-8",
  ico: "image/x-icon",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript; charset=utf-8",
  json: "application/json",
  map: "application/json",
  mjs: "text/javascript; charset=utf-8",
  mp4: "video/mp4",
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  txt: "text/plain; charset=utf-8",
  wasm: "application/wasm",
  webm: "video/webm",
  webmanifest: "application/manifest+json",
  webp: "image/webp",
  woff2: "font/woff2",
};

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const PUBLIC_DIRS = ["assets", "templates"];
const NOSNIFF = ["X-Content-Type-Options", "nosniff"];
const HTML_HEADERS = [["Content-Type", MIME.html], NOSNIFF];
const JSON_HEADERS = [["Content-Type", MIME.json], NOSNIFF];
const MAX_READ = 2 ** 20; // Larger files are streamed.

class HttpError extends Error {
  constructor(status, headers = []) {
    super(STATUS_CODES[status] ?? "Error");
    this.status = status;
    this.headers = headers;
  }
}

/**
 * Build an app from a directory containing layout.html, routes/, templates/ and
 * assets/. An app is a function from a web Request to a web Response, and it
 * never rejects: every failure becomes an error response.
 *
 * base is the path the site is published under. It fills in %base% and changes
 * nothing else: requests still start at /. maxKept is how many characters of
 * replies to keep in memory, to send again.
 */
export function createApp(root, { base = "/", maxKept = 5e7 } = {}) {
  const routeDir = path.join(root, "routes");
  const modules = new Map();
  const pages = new Map();
  const kept = new Map();
  let keptSize = 0;

  async function app(request) {
    const { method, headers } = request;
    const url = new URL(request.url);
    const reply = await answer({ method, url, headers, toWeb: () => request });
    const { body } = reply;
    if (method !== "HEAD") {
      return reply instanceof Response ? reply : new Response(body, reply);
    }
    if (body instanceof ReadableStream) await body.cancel();
    return new Response(null, reply);
  }
  app.answer = (request) => {
    shareStats();
    return answer(request);
  };
  return app;

  /**
   * The app without the web objects, which cost more than everything else here.
   * A request is { method, url, headers, toWeb }, where toWeb makes the Request
   * that a handler gets. A reply is { status, headers, body }, or the Response
   * that a handler returned.
   */
  async function answer(request) {
    try {
      return await dispatch(request);
    } catch (error) {
      return failure(error, request);
    }
  }

  async function dispatch(request) {
    const { method, url } = request;
    const segments = decodePath(url.pathname);
    const last = segments.at(-1) ?? "";
    const ext = path.extname(last).slice(1).toLowerCase();
    const isPublic = PUBLIC_DIRS.includes(segments[0]);
    if (ext === "json" && !isPublic) return endpoint(request);

    if (method !== "GET" && method !== "HEAD") {
      throw new HttpError(405, [["Allow", "GET, HEAD"]]);
    }
    if (isPublic) return staticFile(segments, MIME[ext], request);
    if (ext === "html") {
      const clean = encodePath(segments).replace(/((^|\/)index)?\.html$/i, "");
      const headers = [["Location", `/${clean}${url.search}`]];
      return { status: 308, headers, body: null };
    }
    // A known file type is a missing file (favicon.ico), not a slug (v1.2).
    if (ext in MIME) throw new HttpError(404);

    const { file, slug } = findRoute(segments, ".html");
    const route = {
      url: encodePath(segments),
      path: file.slice(routeDir.length + 1).replaceAll(path.sep, "/"),
      slug,
      query: Object.fromEntries(url.searchParams),
    };
    return renderPage(file, route, request);
  }

  async function staticFile([dir, ...names], type, request) {
    const file = findFile(path.join(root, dir), names.join("/"));
    if (!file) throw new HttpError(404);
    const { size, mtimeMs } = stat(file);
    const etag = `W/"${size}-${mtimeMs}"`;
    const headers = [["Cache-Control", "no-cache"], ["ETag", etag], NOSNIFF];
    const asked = new Headers(request.headers);
    if (asked.get("If-None-Match") === etag) {
      return { status: 304, headers, body: null };
    }
    headers.push(["Content-Type", type ?? "application/octet-stream"]);
    const body = size > MAX_READ ? await openAsBlob(file) : readFileSync(file);

    // Video needs ranges to seek. If-Range takes a strong ETag, unlike ours.
    const [, first, last] =
      asked.get("Range")?.match(/^bytes=(\d*)-(\d*)$/i) ?? [];
    const isRange = (first || last) && !asked.has("If-Range");
    if (!isRange || request.method !== "GET") {
      return { status: 200, headers, body };
    }
    const start = first ? Number(first) : Math.max(size - last, 0);
    const end = first && last ? Math.min(last, size - 1) : size - 1;
    if (start > end) {
      throw new HttpError(416, [["Content-Range", `bytes */${size}`]]);
    }
    headers.push(["Content-Range", `bytes ${start}-${end}/${size}`]);
    return { status: 206, headers, body: body.slice(start, end + 1) };
  }

  /**
   * Find the route file for a path: an exact match first, then the nearest
   * [slug] file walking up the tree, which captures the rest of the path.
   */
  function findRoute(segments, ext) {
    const find = (...names) => findFile(routeDir, names.join("/") + ext);
    if (segments.at(-1) !== "[slug]") {
      const file = find(...segments) ?? find(...segments, "index");
      if (file) return { file };
    }
    // Go no deeper than the folders that exist, or a long path takes seconds.
    let depth = 0;
    let dir = routeDir;
    for (const name of segments.slice(0, -1)) {
      dir = path.join(dir, name);
      if (name !== path.basename(name) || !stat(dir)) break;
      depth++;
    }
    for (; depth >= 0; depth--) {
      const file = find(...segments.slice(0, depth), "[slug]");
      if (file) return { file, slug: segments.slice(depth).join("/") };
    }
    throw new HttpError(404);
  }

  async function endpoint({ method, url, toWeb }) {
    const segments = decodePath(url.pathname.replace(/\.json$/i, ""));
    const { file, slug } = findRoute(segments, ".json.js");
    if (!modules.has(file)) {
      modules.set(file, await import(pathToFileURL(file)));
    }
    const module = modules.get(file);
    const copy = method === "GET" && recall(url, module);
    if (copy) return copy;

    const handler = module[method] ?? (method === "HEAD" ? module.GET : null);
    if (!METHODS.includes(method) || !handler) {
      const allow = METHODS.filter((name) => module[name]);
      throw new HttpError(405, [["Allow", allow.join(", ")]]);
    }
    const query = Object.fromEntries(url.searchParams);
    const result = await handler(toWeb(), { slug, query });
    const status = result ? (result.status ?? 200) : "nothing";
    if (!(status >= 200 && status <= 599)) {
      throw new Error(`${method} ${url.pathname} returned ${status}`);
    }
    const reply = result instanceof Response ? result : json(result);
    const age = method === "GET" && status === 200 && sharedAge(reply.headers);
    if (!age) return reply;

    const isWeb = reply instanceof Response;
    const body = isWeb ? Buffer.from(await reply.arrayBuffer()) : reply.body;
    const expires = Date.now() + age * 1000;
    const { headers } = reply;
    return keep(url, module, { status, headers, body, expires });
  }

  async function renderPage(file, route, request, status = 200, extra = {}) {
    const page = loadPage(file);
    const copy = status === 200 && recall(request.url, page);
    if (copy) return copy;

    // Load data
    const slug = encodePath((route.slug ?? "").split("/"));
    const replies = await Promise.all(
      page.data.map(async ([name, target, scope]) => {
        const url = new URL(target.replaceAll("%slug%", slug), request.url);
        url.search ||= request.url.search;
        const toWeb = () => new Request(url, { headers: request.headers });
        const reply = await endpoint({ method: "GET", url, toWeb });
        return { name, scope, reply };
      })
    );
    const values = { route, ...extra };
    const shared = { ...extra }; // What scripts get
    for (const { name, scope, reply } of replies) {
      if (reply.status >= 400) throw new HttpError(reply.status);
      if (reply.status >= 300) return reply;
      const isWeb = reply instanceof Response;
      values[name] = JSON.parse(isWeb ? await reply.text() : reply.body);
      if (scope !== "server") shared[name] = values[name];
    }

    // Render
    const json = scriptJson(JSON.stringify({ ...route, data: shared }));
    const tokens = {
      base: escapeHtml(base),
      slug: escapeHtml(route.slug ?? ""),
    };
    tokens.title = render(page.title, values, tokens);
    tokens.body = render(page.body, values, tokens);
    tokens.head = `<script>window.route = ${json}</script>`;
    const body = render(page.layout, values, tokens);

    // A page can be sent again for as long as all of its data can. Without
    // data, that is until its files change.
    const expires = Math.min(...replies.map(({ reply }) => reply.expires ?? 0));
    const reply = { status, headers: HTML_HEADERS, body, expires };
    return status === 200 && expires ? keep(request.url, page, reply) : reply;
  }

  /**
   * Read a page and its layout, inline their templates and lift out their
   * directives. This is done again only when one of the files has changed.
   */
  function loadPage(file) {
    const last = pages.get(file);
    if (last?.files.every(([name, time]) => stat(name)?.ctimeMs === time)) {
      return last;
    }
    const files = new Map();
    const page = { data: [], title: "simp" };
    const read = (file, parents = []) => {
      if (parents.includes(file)) {
        const chain = [...parents, file].join(" -> ");
        throw new Error(`Circular @template: ${chain}`);
      }
      files.set(file, stat(file)?.ctimeMs);
      return readFileSync(file, "utf8").replace(
        /<!--\s*@(template|data|title)\s+(.*?)\s*-->/g,
        (comment, type, value) => {
          if (type === "template") {
            const template = path.join(root, "templates", `${value}.html`);
            return read(template, [...parents, file]);
          }
          if (type === "data") page.data.push(value.split(/\s+/));
          if (type === "title") page.title = value;
          return "";
        }
      );
    };
    page.layout = parse(read(path.join(root, "layout.html")));
    page.body = parse(read(file));
    page.title = parse(page.title);
    page.files = [...files];
    pages.set(file, page);
    return page;
  }

  /** The reply kept for a URL, if what made it is the same and it is not old. */
  function recall(url, source) {
    const copy = kept.get(url.href);
    const isRight = copy?.source === source && copy.reply.expires > Date.now();
    return isRight ? copy.reply : null;
  }

  /** Keep a reply to send again, in place of the oldest if there are many. */
  function keep({ href }, source, reply) {
    drop(href);
    kept.set(href, { source, reply });
    keptSize += reply.body.length;
    for (const oldest of kept.keys()) {
      if (keptSize <= maxKept) break;
      drop(oldest);
    }
    return reply;
  }

  function drop(href) {
    keptSize -= kept.get(href)?.reply.body.length ?? 0;
    kept.delete(href);
  }

  async function failure(error, request) {
    const { status, message, headers } =
      error instanceof HttpError ? error : new HttpError(500);
    const { method, url } = request;
    if (status >= 500) console.error(method, url.href, error);
    if (url.pathname.endsWith(".json")) {
      return json({ status, headers, body: { error: message } });
    }
    const file = path.join(root, "error.html");
    const route = { url: url.pathname.slice(1), query: {} };
    const data = { status, message };
    const reply = await renderPage(file, route, request, status, data).catch(
      () => ({ status, headers: [["Content-Type", MIME.txt]], body: message })
    );
    return {
      status: reply.status,
      headers: [...reply.headers, ...headers],
      body: reply.body,
    };
  }
}

/** Turn what a handler returned into a reply with a JSON body. */
function json({ status = 200, headers, body = {} }) {
  if (headers) {
    headers = new Headers(headers);
    if (!headers.has("Content-Type")) headers.set("Content-Type", MIME.json);
    headers.set(...NOSNIFF);
  }
  const isEmpty = [204, 205, 304].includes(status);
  const text = isEmpty ? null : JSON.stringify(body);
  return { status, headers: headers ?? JSON_HEADERS, body: text };
}

/** For how many seconds a reply says that anyone may be sent a copy of it. */
function sharedAge(headers) {
  if (headers === JSON_HEADERS) return 0;
  const control = headers.get("Cache-Control") ?? "";
  if (/private|no-store|no-cache/i.test(control)) return 0;
  if (headers.has("Set-Cookie") || headers.has("Vary")) return 0;
  return Number(control.match(/s-maxage=(\d+)/i)?.[1] ?? 0);
}

/** Join a name onto a directory, if that makes a file inside it. */
function findFile(dir, name) {
  const file = path.join(dir, name);
  return file.startsWith(dir + path.sep) && stat(file)?.isFile() ? file : null;
}

/** Synchronous, because a trip through the thread pool takes 30 times longer. */
function stat(file) {
  if (stats?.has(file)) return stats.get(file);
  let info;
  try {
    info = statSync(file, { throwIfNoEntry: false });
  } catch {
    // Not a possible name, such as one that is too long
  }
  stats?.set(file, info);
  return info;
}

let stats = null;

/** Let requests that reach a server at the same moment share what stat says. */
function shareStats() {
  if (stats) return;
  stats = new Map();
  setImmediate(() => (stats = null));
}

function decodePath(pathname) {
  try {
    return pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new HttpError(400);
  }
}

function encodePath(segments) {
  return segments.map(encodeURIComponent).join("/");
}
