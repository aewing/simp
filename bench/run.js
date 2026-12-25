/**
 * Measure simp against other ways to serve the same page and the same JSON.
 *
 *   cd bench && npm install
 *   node run.js [--apps simp,hono] [--runtime node|bun] [--rounds 5]
 *               [--seconds 5] [--only startup|load] [--out file.json]
 *
 * The first run installs and builds the other frameworks, about 550 MB.
 * Apps take turns in every round, so a machine that slows down slows everyone.
 */
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import autocannon from "autocannon";
import { articles } from "./articles.js";

const APPS = {
  node: { name: "No framework", start: "server.js", bun: true },
  simp: { name: "simp", start: "server.js", bun: true },
  express: { name: "Express", start: "server.js", bun: true },
  fastify: { name: "Fastify", start: "server.js", bun: true },
  hono: { name: "Hono", start: "server.js", bun: true },
  astro: { name: "Astro", start: "dist/server/entry.mjs" },
  next: { name: "Next.js", start: "node_modules/next/dist/bin/next start" },
};
const PORT = 4100;
const URL_BASE = `http://localhost:${PORT}`;
const TESTS = {
  page: { url: URL_BASE },
  json: { url: `${URL_BASE}/articles.json` },
};
// Two things that only simp does unasked: reuse a page, and compress one.
const SIMP_TESTS = {
  kept: { url: `${URL_BASE}/kept` },
  gzip: { url: URL_BASE, headers: { "Accept-Encoding": "gzip" } },
};
const testsFor = (id) => ({ ...TESTS, ...(id === "simp" && SIMP_TESTS) });
const { values: options } = parseArgs({
  options: {
    apps: { type: "string" },
    runtime: { type: "string", default: "node" },
    rounds: { type: "string", default: "5" },
    seconds: { type: "string", default: "5" },
    only: { type: "string" },
    out: { type: "string" },
  },
});
const { runtime, only } = options;
const rounds = Number(options.rounds);
const seconds = Number(options.seconds);

const ids = (options.apps?.split(",") ?? Object.keys(APPS)).filter(
  (id) => runtime === "node" || APPS[id].bun
);
// No telemetry, and no Bun flags left over from the shell.
const quiet = {
  ASTRO_TELEMETRY_DISABLED: "1",
  NEXT_TELEMETRY_DISABLED: "1",
  BUN_OPTIONS: "",
};

const appDir = (id) => path.join(import.meta.dirname, "apps", id);

/** Install and build an app the first time it is needed. */
function prepare(id) {
  const cwd = appDir(id);
  const file = path.join(cwd, "package.json");
  if (!existsSync(file) || existsSync(path.join(cwd, "node_modules"))) return;
  const npm = (...args) =>
    execFileSync("npm", args, {
      cwd,
      env: { ...process.env, ...quiet },
      stdio: "inherit",
    });
  npm("install", "--no-audit", "--no-fund");
  if (JSON.parse(readFileSync(file, "utf8")).scripts?.build)
    npm("run", "build");
}

/** Start an app and wait until it answers. Returns how long that took. */
async function start(id) {
  // A server left over from the last app would answer in this one's place.
  if (await fetch(URL_BASE).catch(() => null)) {
    throw new Error(`Something else is using port ${PORT}`);
  }
  const began = performance.now();
  const server = spawn(
    runtime === "bun" ? "bun" : process.execPath,
    APPS[id].start.split(" "),
    {
      cwd: appDir(id),
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT,
        HOST: "localhost",
        ...quiet,
      },
      stdio: ["ignore", "ignore", "inherit"],
    }
  );
  const exited = new Promise((resolve) => server.once("exit", resolve));
  const stop = () => (server.kill(), exited);
  while (true) {
    if (server.exitCode !== null) throw new Error(`${id} exited`);
    if (performance.now() - began > 20_000) throw new Error(`${id} timed out`);
    try {
      const response = await fetch(URL_BASE);
      await response.text();
      if (response.ok) break;
    } catch {}
    await sleep(2);
  }
  return { pid: server.pid, ms: performance.now() - began, stop };
}

/** Every app has to do the same work, or the numbers mean nothing. */
async function check(id) {
  const { stop } = await start(id);
  try {
    // React puts comments between text and values.
    const get = async () =>
      (await (await fetch(URL_BASE)).text()).replace(/<!--.*?-->/g, "");
    const view = (html) => Number(html.match(/Page view (\d+)/)?.[1]);
    const html = await get();
    if (view(await get()) !== view(html) + 1) {
      throw new Error(`${id} does not render every response`);
    }
    for (const { slug, title, summary } of articles) {
      const safe = title.replace("&", "&amp;").replace("<", "&lt;");
      const link = html.includes(`href="/article/${slug}"`);
      const text =
        html.includes(safe) || html.includes(safe.replace(">", "&gt;"));
      if (!link || !text || !html.includes(summary)) {
        throw new Error(`${id} does not render ${slug}`);
      }
    }
    const json = await (await fetch(`${URL_BASE}/articles.json`)).json();
    if (JSON.stringify(json) !== JSON.stringify(articles)) {
      throw new Error(`${id} serves different JSON`);
    }
  } finally {
    await stop();
  }
}

/** Seconds of CPU a process has used, on Linux. */
function cpuTime(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
      .split(") ")[1]
      .split(" ");
    return (Number(stat[11]) + Number(stat[12])) / 100;
  } catch {
    return NaN;
  }
}

async function load(pid, { url, headers }, duration) {
  const cpu = cpuTime(pid);
  const result = await autocannon({
    url,
    headers,
    duration,
    connections: 50,
    workers: 2,
  });
  if (result.non2xx || result.errors)
    throw new Error(`${url} failed under load`);
  return {
    rate: result.requests.total / result.duration,
    p99: result.latency.p99,
    cpu: (cpuTime(pid) - cpu) / result.duration,
  };
}

/** What `npm install` puts on disk. simp is its own source files. */
function footprint(id) {
  if (id === "node") return { packages: 0, bytes: 0 };
  if (id === "simp") {
    const files = ["simp.js", "serve.js", "assets/render.js"];
    const size = (file) =>
      statSync(path.join(import.meta.dirname, "..", file)).size;
    return {
      packages: 0,
      bytes: files.reduce((sum, file) => sum + size(file), 0),
    };
  }
  const modules = path.join(appDir(id), "node_modules");
  const lock = JSON.parse(
    readFileSync(path.join(modules, ".package-lock.json"), "utf8")
  );
  const packages = Object.keys(lock.packages).filter((name) =>
    existsSync(path.join(appDir(id), name))
  ).length;
  const bytes = readdirSync(modules, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce(
      (sum, { parentPath, name }) =>
        sum + statSync(path.join(parentPath, name)).size,
      0
    );
  return { packages, bytes };
}

const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const summary = (list) => ({
  median: median(list),
  low: Math.min(...list),
  high: Math.max(...list),
});

const samples = Object.fromEntries(
  ids.map((id) => {
    const tests = Object.keys(testsFor(id)).map((test) => [test, []]);
    return [id, { startup: [], ...Object.fromEntries(tests) }];
  })
);
for (const id of ids) prepare(id);
for (const id of ids) await check(id);

for (let round = 0; round < rounds; round++) {
  // Start each round with a different app.
  for (const id of [
    ...ids.slice(round % ids.length),
    ...ids.slice(0, round % ids.length),
  ]) {
    if (only !== "load") {
      for (let i = 0; i < 3; i++) {
        const { ms, stop } = await start(id);
        samples[id].startup.push(ms);
        await stop();
      }
    }
    if (only !== "startup") {
      const { pid, stop } = await start(id);
      for (const [key, test] of Object.entries(testsFor(id))) {
        await load(pid, test, Math.min(2, seconds));
        samples[id][key].push(await load(pid, test, seconds));
      }
      await stop();
    }
  }
}

const results = ids.map((id) => {
  const { startup, ...tests } = samples[id];
  const rates = (list) =>
    list.length && {
      ...summary(list.map(({ rate }) => Math.round(rate))),
      p99: median(list.map(({ p99 }) => p99)),
      cpu: Number(median(list.map(({ cpu }) => cpu)).toFixed(2)),
    };
  return {
    id,
    name: APPS[id].name,
    ...footprint(id),
    startup: startup.length && summary(startup.map(Math.round)),
    ...Object.fromEntries(
      Object.entries(tests).map(([key, list]) => [key, rates(list)])
    ),
  };
});
console.table(
  results.map(({ name, packages, bytes, startup, page, json, ...rest }) => ({
    name,
    packages,
    KB: Math.round(bytes / 1000),
    "startup ms": startup?.median,
    "page/s": page?.median,
    "page range": page && `${page.low}-${page.high}`,
    "page cpu": page?.cpu,
    "json/s": json?.median,
    "json range": json && `${json.low}-${json.high}`,
    "json cpu": json?.cpu,
    "kept/s": rest.kept?.median,
    "gzip/s": rest.gzip?.median,
  }))
);
if (options.out) {
  const version =
    runtime === "bun"
      ? execFileSync("bun", ["--version"], { encoding: "utf8" }).trim()
      : process.version.slice(1);
  const machine = { cpu: cpus()[0].model, cores: availableParallelism() };
  const report = { runtime, version, machine, rounds, seconds, results };
  writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`);
}
