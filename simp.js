import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer, STATUS_CODES } from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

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
const NOSNIFF = { "X-Content-Type-Options": "nosniff" };

class HttpError extends Error {
  constructor(status, headers = {}) {
    super(STATUS_CODES[status] ?? "Error");
    this.status = status;
    this.headers = headers;
  }
}

/**
 * Build an app from a directory containing layout.html, routes/, templates/ and
 * assets/. An app is a function from a web Request to a web Response, and it
 * never rejects: every failure becomes an error response.
 */
export function createApp(root) {
  const routeDir = path.join(root, "routes");
  const templateDir = path.join(root, "templates");

  return async function app(request) {
    let response;
    try {
      response = await dispatch(request);
    } catch (error) {
      response = await errorResponse(error, request);
    }
    if (request.method === "HEAD") {
      await response.body?.cancel();
      return new Response(null, response);
    }
    return response;
  };

  async function dispatch(request) {
    const url = new URL(request.url);
    const segments = decodePath(url.pathname);
    const ext = extension(segments.at(-1) ?? "");

    if (PUBLIC_DIRS.includes(segments[0])) {
      requireRead(request);
      const [dir, ...rest] = segments;
      return staticFile(inside(path.join(root, dir), rest), request);
    }
    if (ext === "json") return endpoint(request);

    requireRead(request);
    if (ext === "html") {
      return new Response(null, {
        status: 308,
        headers: { Location: cleanPath(segments) + url.search },
      });
    }
    // A known file type is a missing file (favicon.ico), not a slug (v1.2).
    if (ext in MIME) throw new HttpError(404);
    return page(segments, request);
  }

  /**
   * Find the route file for a path: an exact match first, then the nearest
   * [slug] file walking up the tree, which captures the rest of the path.
   */
  async function findRoute(segments, ext) {
    if (segments.at(-1) !== "[slug]") {
      const index = inside(routeDir, [...segments, `index${ext}`]);
      const exact = segments.length ? inside(routeDir, segments) : null;
      for (const file of [exact && exact + ext, index]) {
        if (await fileInfo(file)) return { file };
      }
    }
    for (let i = segments.length - 1; i >= 0; i--) {
      const file = inside(routeDir, [...segments.slice(0, i), `[slug]${ext}`]);
      if (await fileInfo(file))
        return { file, slug: segments.slice(i).join("/") };
    }
    throw new HttpError(404);
  }

  async function endpoint(request) {
    const url = new URL(request.url);
    const segments = decodePath(url.pathname.replace(/\.json$/, ""));
    const { file, slug } = await findRoute(segments, ".json.js");
    const module = await import(pathToFileURL(file));

    const { method } = request;
    const handler = module[method] ?? (method === "HEAD" ? module.GET : null);
    if (!METHODS.includes(method) || !handler) {
      const allow = METHODS.filter((name) => module[name]);
      throw new HttpError(405, { Allow: allow.join(", ") });
    }

    const query = Object.fromEntries(url.searchParams);
    const result = await handler(request, { slug, query });
    if (result instanceof Response) return result;
    if (!result) throw new Error(`${method} ${url.pathname} returned nothing`);

    const { status = 200, body = {}, headers } = result;
    if ([204, 205, 304].includes(status)) {
      return new Response(null, { status, headers });
    }
    const response = Response.json(body, { status, headers });
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  }

  async function page(segments, request) {
    const { file, slug } = await findRoute(segments, ".html");
    const route = {
      path: path.relative(routeDir, file).replaceAll(path.sep, "/"),
      slug,
      query: Object.fromEntries(new URL(request.url).searchParams),
    };
    return renderPage(file, { route, request });
  }

  async function renderPage(file, { route, request, data = {}, status = 200 }) {
    const [layout, body] = await Promise.all([
      loadSource(path.join(root, "layout.html")),
      loadSource(file),
    ]);
    const directives = [...layout.directives, ...body.directives];

    // Load data
    const results = await Promise.all(
      directives
        .filter(({ type }) => type === "data")
        .map(async ({ value }) => {
          const [name, target] = value.split(/\s+/);
          return [name, await endpoint(dataRequest(target, route, request))];
        })
    );
    for (const [name, response] of results) {
      if (response.status >= 400) throw new HttpError(response.status);
      if (response.status >= 300) return response;
      data[name] = await response.json();
    }

    // Render
    const scopes = [{ route, ...data }];
    const tokens = { slug: escapeHtml(route.slug ?? "") };
    const title = directives.findLast(({ type }) => type === "title");
    tokens.title = render(title?.value ?? "simp", scopes, tokens);
    const html = render(layout.source, scopes, {
      ...tokens,
      head: `<script>window.route = ${scriptJson({ ...route, data })}</script>`,
      body: render(body.source, scopes, tokens),
    });
    return new Response(html, {
      status,
      headers: { "Content-Type": MIME.html, ...NOSNIFF },
    });
  }

  /** Read an HTML file, inline its templates and lift out its directives. */
  async function loadSource(file, parents = []) {
    if (parents.includes(file)) {
      throw new Error(`Circular @template: ${[...parents, file].join(" -> ")}`);
    }
    const directives = [];
    const parts = [];
    let end = 0;
    const text = await readFile(file, "utf8");
    for (const match of text.matchAll(
      /<!--\s*@(template|data|title)\s+(.*?)\s*-->/g
    )) {
      const [comment, type, value] = match;
      parts.push(text.slice(end, match.index));
      end = match.index + comment.length;
      if (type === "template") {
        const template = path.join(templateDir, `${value}.html`);
        const child = await loadSource(template, [...parents, file]);
        parts.push(child.source);
        directives.push(...child.directives);
      } else {
        directives.push({ type, value });
      }
    }
    parts.push(text.slice(end));
    return { source: parts.join(""), directives };
  }

  async function errorResponse(error, request) {
    const { status, message, headers } =
      error instanceof HttpError ? error : new HttpError(500);
    if (status >= 500) console.error(request.method, request.url, error);

    if (new URL(request.url).pathname.endsWith(".json")) {
      return Response.json(
        { error: message },
        { status, headers: { ...headers, ...NOSNIFF } }
      );
    }
    let response;
    try {
      response = await renderPage(path.join(root, "error.html"), {
        route: { query: {} },
        request,
        data: { status, message },
        status,
      });
    } catch {
      response = new Response(message, {
        status,
        headers: { "Content-Type": MIME.txt },
      });
    }
    for (const [name, value] of Object.entries(headers)) {
      response.headers.set(name, value);
    }
    return response;
  }
}

/** Serve an app over HTTP. Resolves with the server once it is listening. */
export function serve(app, port, host) {
  const server = createServer(async (req, res) => {
    let request;
    try {
      request = toRequest(req);
    } catch {
      res.writeHead(400).end(STATUS_CODES[400]);
      return;
    }
    const { status, headers, body } = await app(request);
    res.writeHead(status, [...headers].flat());
    if (!body) return res.end();
    try {
      await pipeline(Readable.fromWeb(body), res);
    } catch (error) {
      // The client going away mid-response is routine.
      if (error.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(error);
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve(server));
  });
}

function toRequest(req) {
  if (!req.url.startsWith("/")) throw new Error("Unsupported request target");
  const hasBody = !["GET", "HEAD"].includes(req.method);
  // Concatenate: new URL("//evil.example", base) would replace the host.
  return new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: hasBody ? Readable.toWeb(req) : undefined,
    duplex: "half",
  });
}

function requireRead({ method }) {
  if (method !== "GET" && method !== "HEAD") {
    throw new HttpError(405, { Allow: "GET, HEAD" });
  }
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

function cleanPath(segments) {
  const clean = [...segments.slice(0, -1), segments.at(-1).slice(0, -5)];
  if (clean.at(-1) === "index") clean.pop();
  return `/${encodePath(clean)}`;
}

/** Join segments onto a directory, or null if the result would escape it. */
function inside(base, segments) {
  const file = path.join(base, ...segments);
  return file.startsWith(base + path.sep) ? file : null;
}

function extension(file) {
  return path.extname(file).slice(1).toLowerCase();
}

async function fileInfo(file) {
  const info = file && (await stat(file).catch(() => null));
  return info?.isFile() ? info : null;
}

async function staticFile(file, request) {
  const info = await fileInfo(file);
  if (!info) throw new HttpError(404);
  const headers = {
    "Cache-Control": "no-cache",
    ETag: `W/"${info.size.toString(36)}-${info.mtimeMs.toString(36)}"`,
    ...NOSNIFF,
  };
  if (request.headers.get("If-None-Match") === headers.ETag) {
    return new Response(null, { status: 304, headers });
  }
  headers["Content-Type"] = MIME[extension(file)] ?? "application/octet-stream";
  headers["Content-Length"] = info.size;
  return new Response(Readable.toWeb(createReadStream(file)), { headers });
}

/** @data requests carry the page's headers and, unless they set one, its query. */
function dataRequest(target, route, request) {
  const slug = encodePath((route.slug ?? "").split("/"));
  const url = new URL(target.replaceAll("%slug%", slug), request.url);
  url.search ||= new URL(request.url).search;
  return new Request(url, { headers: request.headers });
}

const KEY = String.raw`\s*([\w.[\]-]+)\s*`;
const TAGS = new RegExp(
  [
    String.raw`<script\b[^]*?</script\s*>`,
    String.raw`{{([#^])${KEY}}}([^]*?){{/\s*\2\s*}}`,
    `{{{${KEY}}}}`,
    `{{${KEY}}}`,
    `{{[#^/]${KEY}}}`,
    "%(slug|title|head|body)%",
  ].join("|"),
  "gi"
);

/**
 * Fill in a template in a single pass, so rendered values are never themselves
 * treated as template source. Scripts are left alone, because HTML escaping is
 * not safe there; they read window.route instead.
 */
function render(source, scopes, tokens) {
  return source.replace(
    TAGS,
    (match, kind, section, inner, raw, escaped, unbalanced, token) => {
      if (section) {
        const value = lookup(scopes, section);
        const items = Array.isArray(value) ? value : value ? [value] : [];
        if (kind === "^")
          return items.length ? "" : render(inner, scopes, tokens);
        return items
          .map((item) => render(inner, [item, ...scopes], tokens))
          .join("");
      }
      if (unbalanced) throw new Error(`Unbalanced section: ${match}`);
      if (raw) return String(lookup(scopes, raw) ?? "");
      if (escaped) return escapeHtml(lookup(scopes, escaped) ?? "");
      if (token) return tokens[token] ?? match;
      return match;
    }
  );
}

/** Resolve a key like "article.tags[0]" against the innermost scope with it. */
function lookup(scopes, key) {
  if (key === ".") return scopes[0];
  const steps = key.split(/[.[\]]+/).filter(Boolean);
  const has = (value, step) => value != null && Object.hasOwn(value, step);
  return steps.reduce(
    (value, step) => (has(value, step) ? value[step] : undefined),
    scopes.find((scope) => has(scope, steps[0]))
  );
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) => `&#${char.charCodeAt(0)};`
  );
}

/** JSON that is safe inside a script element. */
function scriptJson(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}
