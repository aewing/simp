/**
 * Measure simp behind its own server, then behind the one in ../blood.
 *
 *   node blood.js [--rounds 5] [--seconds 3] [--out file.json]
 *
 * It needs Node, Bun, wrk (https://github.com/wg/wrk) and a built simp-front.
 * The client in run.js cannot ask for pages as fast as simp-front sends them, so
 * do not compare these figures with those.
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const PORT = 4101;
const URL_BASE = `http://localhost:${PORT}`;
const SERVERS = [
  { id: "node", runtime: "node", app: "node/server.js" },
  { id: "simp", runtime: "node", app: "simp/server.js" },
  { id: "blood", runtime: "node", app: "simp/blood.js" },
  { id: "simp", runtime: "bun", app: "simp/server.js" },
  { id: "blood", runtime: "bun", app: "simp/blood.js" },
];
const TESTS = {
  page: ["/"],
  gzip: ["/", "-H", "Accept-Encoding: gzip"],
  json: ["/articles.json"],
  kept: ["/kept"],
};
const { values: options } = parseArgs({
  options: {
    rounds: { type: "string", default: "5" },
    seconds: { type: "string", default: "3" },
    out: { type: "string" },
  },
});
const rounds = Number(options.rounds);
const seconds = Number(options.seconds);

async function start({ runtime, app }) {
  if (await fetch(URL_BASE).catch(() => null)) {
    throw new Error(`Something else is using port ${PORT}`);
  }
  const server = spawn(
    runtime === "bun" ? "bun" : process.execPath,
    [path.join(import.meta.dirname, "apps", app)],
    {
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT,
        HOST: "localhost",
        BUN_OPTIONS: "",
      },
      stdio: ["ignore", "ignore", "inherit"],
    }
  );
  while (!(await fetch(URL_BASE).catch(() => null))) {
    if (server.exitCode !== null) throw new Error(`${app} exited`);
    await sleep(5);
  }
  return server;
}

/** Requests answered each second, with 50 connections. */
function load([url, ...headers], duration) {
  const args = ["-t2", "-c50", `-d${duration}`, ...headers, URL_BASE + url];
  const report = execFileSync("wrk", args, { encoding: "utf8" });
  if (/Non-2xx|Socket errors/.test(report)) throw new Error(report);
  return Math.round(Number(report.match(/Requests\/sec:\s+([\d.]+)/)[1]));
}

const testsFor = ({ id }) =>
  // The page written by hand is only there to be made, not kept or compressed.
  Object.entries(TESTS).filter(
    ([test]) => id !== "node" || test === "page" || test === "json"
  );
const samples = SERVERS.map((server) =>
  Object.fromEntries(testsFor(server).map(([test]) => [test, []]))
);
for (let round = 0; round < rounds; round++) {
  // Start each round with a different server.
  for (let turn = 0; turn < SERVERS.length; turn++) {
    const i = (round + turn) % SERVERS.length;
    const server = await start(SERVERS[i]);
    for (const [test, request] of testsFor(SERVERS[i])) {
      load(request, 1);
      samples[i][test].push(load(request, seconds));
    }
    server.kill();
    await once(server, "exit");
    // simp-front stops when it sees that the server has.
    while (await fetch(URL_BASE).catch(() => null)) await sleep(5);
  }
}

const summary = (list) => ({
  median: list.toSorted((a, b) => a - b)[list.length >> 1],
  low: Math.min(...list),
  high: Math.max(...list),
});
const results = SERVERS.map(({ id, runtime }, i) => ({
  id,
  runtime,
  ...Object.fromEntries(
    Object.entries(samples[i]).map(([test, list]) => [test, summary(list)])
  ),
}));
console.table(
  results.map(({ id, runtime, ...tests }) => ({
    id,
    runtime,
    ...Object.fromEntries(
      Object.entries(tests).map(([test, { median, low, high }]) => [
        test,
        `${median} (${low}-${high})`,
      ])
    ),
  }))
);
if (options.out) {
  const bun = execFileSync("bun", ["--version"], { encoding: "utf8" }).trim();
  const report = {
    node: process.version.slice(1),
    bun,
    machine: { cpu: cpus()[0].model, cores: availableParallelism() },
    rounds,
    seconds,
    results,
  };
  writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`);
}
