/**
 * Take pictures of the site, to see how a system draws it. Text, scrollbars and
 * high contrast differ on Windows, macOS and Linux, so looks.yml runs this on all
 * three. It needs playwright. Usage: node .github/looks.js <folder>
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import * as playwright from "playwright";
import { createApp, serve } from "../simp.js";

const out = process.argv[2] ?? "looks";
const PAGES = [
  ["home", "", null],
  ["code", "", ".made"],
  ["guide", "guide", "#pages"],
  ["demo", "examples", "#search"],
  ["charts", "benchmarks", ".pair"],
  ["editor", "playground", ".playground"],
];
const isLinux = process.platform === "linux";
const BROWSERS = {
  // In a window, because without one Chrome draws text and scrollbars its own way.
  chrome: ["chromium", { channel: "chrome", headless: isLinux }],
  firefox: ["firefox", { headless: isLinux }],
  safari: ["webkit", {}],
};
const LOOKS = {
  light: { colorScheme: "light" },
  dark: { colorScheme: "dark" },
  contrast: { colorScheme: "dark", forcedColors: "active" },
};

await mkdir(out, { recursive: true });
const app = createApp(path.join(import.meta.dirname, ".."));
const server = await serve(app, 0, "127.0.0.1");
const base = `http://127.0.0.1:${server.address().port}/`;
let problems = 0;

for (const [name, [engine, options]] of Object.entries(BROWSERS)) {
  const browser = await playwright[engine].launch({
    ...options,
    ignoreDefaultArgs: engine === "chromium" ? ["--hide-scrollbars"] : [],
  });
  for (const [look, settings] of Object.entries(LOOKS)) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      ...settings,
    });
    for (const [title, url, selector] of PAGES) {
      await page.goto(base + url, { waitUntil: "networkidle" });
      const wrong = await page.evaluate((target) => {
        const element = target && document.querySelector(target);
        if (element) {
          const top = element.getBoundingClientRect().top + scrollY - 80;
          scrollTo({ top, behavior: "instant" });
        }
        const root = document.documentElement;
        return [
          root.scrollWidth > root.clientWidth && "is wider than its window",
          ...Array.from(document.fonts, ({ family, status }) =>
            status === "error" ? `cannot load ${family}` : null
          ),
        ].filter(Boolean);
      }, selector);
      for (const problem of wrong) {
        console.error(`${name} ${look} /${url} ${problem}`);
        problems++;
      }
      // The first picture after scrolling can be out of date.
      await page.screenshot();
      await page.screenshot({
        path: path.join(
          out,
          `${process.platform}-${name}-${look}-${title}.png`
        ),
      });
    }
    await page.close();
  }
  await browser.close();
}
server.close();
process.exitCode = problems ? 1 : 0;
