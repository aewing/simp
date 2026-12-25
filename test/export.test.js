import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { exportSite } from "../export.js";

const site = path.join(import.meta.dirname, "..");
const fixture = path.join(import.meta.dirname, "fixture");

describe("static export", () => {
  let dir;
  before(async () => (dir = await mkdtemp(path.join(os.tmpdir(), "simp-"))));
  after(() => rm(dir, { recursive: true }));

  test("saves every linked page of this site, under a base path", async () => {
    const out = path.join(dir, "site");
    const urls = await exportSite(site, out, "/simp/");
    const read = (file) => readFile(path.join(out, file), "utf8");

    assert.ok(urls.includes("/article/hello-world"));
    assert.match(await read("index.html"), /<base href="\/simp\/" \/>/);
    assert.match(
      await read("article/hello-world.html"),
      /<h1[^>]*>Hello, world!/
    );
    assert.match(await read("hello/café.html"), /<h1>Hello, café/);
    assert.match(await read("404.html"), /<h1>Not Found/);
    assert.equal(JSON.parse(await read("articles.json")).articles.length, 3);
    // Imported by a script, so no page links to it.
    assert.match(await read("assets/render.js"), /export function render/);
  });

  /** Export the fixture with this as its homepage. */
  async function exportHome(name, html, base) {
    const root = path.join(dir, name);
    await cp(fixture, root, { recursive: true });
    await writeFile(path.join(root, "routes/index.html"), html);
    return exportSite(root, path.join(dir, `${name}-out`), base);
  }

  test("follows links once, and ignores other sites and code samples", async () => {
    const urls = await exportHome(
      "links",
      `<a href="/docs/">1</a> <a class="b" href="docs/?a=1&amp;b=2#c">2</a>
       <a href="https://example.com/nope">3</a> <a href="mailto:a@b.c">4</a>
       &lt;a href="/nope.json">`
    );
    assert.deepEqual(urls, ["/", "/docs/"]);
  });

  test("reports broken links and links outside the base path", async () => {
    await assert.rejects(
      exportHome("broken", `<a href="/article/nope">1</a>`),
      {
        message: "/ links to /article/nope, which is 404",
      }
    );
    await assert.rejects(
      exportHome("outside", `<a href="/docs">1</a>`, "/x/"),
      {
        message: "/ links to /docs, which is outside /x/",
      }
    );
  });
});
