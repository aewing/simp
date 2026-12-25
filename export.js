import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createApp } from "./simp.js";

const ORIGIN = "http://localhost";

/**
 * Write a site as static files, for hosts that cannot run a server. It starts at
 * the homepage and follows every link, so a page nothing links to is left out,
 * and a link that does not work is an error. Returns the paths written.
 */
export async function exportSite(root, out, base = "/") {
  const app = createApp(root, { base });
  const found = new Map([["/", "the export"]]);
  const problems = [];

  for (const dir of ["assets", "templates"]) {
    await cp(path.join(root, dir), path.join(out, dir), { recursive: true });
  }

  // A Map visits entries that are added while it is being iterated.
  for (const [url, from] of found) {
    const response = await app(new Request(ORIGIN + url));
    if (!response.ok) {
      problems.push(`${from} links to ${url}, which is ${response.status}`);
      continue;
    }
    const isPage = response.headers
      .get("Content-Type")
      ?.startsWith("text/html");
    const body = Buffer.from(await response.arrayBuffer());
    await write(out, isPage ? pageFile(url) : url, body);
    if (!isPage) continue;

    for (const link of links(body.toString(), base, url)) {
      if (!link.startsWith(base)) {
        problems.push(`${url} links to ${link}, which is outside ${base}`);
        continue;
      }
      const target = link.slice(base.length - 1);
      if (!found.has(target)) found.set(target, url);
    }
  }
  if (problems.length) throw new Error(problems.join("\n"));

  // Static hosts serve 404.html for anything missing. No route can match .txt.
  const missing = await app(new Request(`${ORIGIN}/404.txt`));
  await write(out, "/404.html", Buffer.from(await missing.arrayBuffer()));
  return [...found.keys()];
}

function pageFile(url) {
  return url.endsWith("/") ? `${url}index.html` : `${url}.html`;
}

async function write(out, url, body) {
  const file = path.join(out, decodeURI(url));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
}

/** The path of every same-origin href and src in a page. */
function links(html, base, url) {
  const page = new URL(base + url.slice(1), ORIGIN);
  const relativeTo = new URL(
    html.match(/<base href="([^"]*)"/)?.[1] ?? "",
    page
  );
  return [...html.matchAll(/<[a-z][^>]*?\s(?:href|src)="([^"]*)"/gi)]
    .map(([, link]) => new URL(link.replaceAll("&amp;", "&"), relativeTo))
    .filter(({ origin }) => origin === ORIGIN)
    .map(({ pathname }) => pathname);
}

if (process.argv[1] === import.meta.filename) {
  const [base = "/"] = process.argv.slice(2);
  const out = path.join(import.meta.dirname, "dist");
  await rm(out, { recursive: true, force: true });
  const urls = await exportSite(import.meta.dirname, out, base);
  console.log(`Exported to dist/ for ${base}:\n${urls.sort().join("\n")}`);
}
