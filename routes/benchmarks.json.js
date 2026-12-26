import blood from "../data/benchmarks-blood.json" with { type: "json" };
import bun from "../data/benchmarks-bun.json" with { type: "json" };
import node from "../data/benchmarks-node.json" with { type: "json" };

const count = (n) => Math.round(n).toLocaleString("en-US");
const size = (bytes) => {
  if (bytes >= 1e7) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.round(bytes / 1e3)} KB`;
};
const frameworks = ({ results }) => results.filter(({ id }) => id !== "node");

/** Turn a measurement into bars, best first, each a share of the longest. */
function bars(results, read, { format = count, least = false } = {}) {
  const rows = results.map((result) => ({ ...result, value: read(result) }));
  const longest = Math.max(...rows.map(({ value }) => value));
  return rows
    .sort((a, b) => (least ? a.value - b.value : b.value - a.value))
    .map(({ id, name, value }) => ({
      name,
      kind: id,
      label: format(value),
      share: (value / longest).toFixed(4),
    }));
}

/** Squares whose areas are to scale: the side is the square root of the size. */
function squares(results) {
  const largest = Math.max(...results.map(({ bytes }) => bytes));
  return results
    .toSorted((a, b) => a.bytes - b.bytes)
    .map(({ id, name, bytes }) => ({
      name,
      kind: id,
      label: size(bytes),
      side: Math.sqrt(bytes / largest).toFixed(4),
    }));
}

/** simp making every page, simp reusing one, and hand-written code making it. */
function reuse({ results }) {
  const [none, simp] = ["node", "simp"].map((id) =>
    results.find((result) => result.id === id)
  );
  const rows = [
    { ...simp, name: "simp, reused", page: simp.kept },
    { ...simp, name: "simp" },
    none,
  ];
  return bars(rows, (r) => r.page.median);
}

/** simp behind its own server and behind the one in blood/, on each runtime. */
function bloodCharts({ results }) {
  const names = { node: "No framework", simp: "simp", blood: "simp + Blood" };
  const chart = (test, title, runtime) => ({
    title: `${title}, on ${runtime === "bun" ? "Bun" : "Node"}`,
    note: "Longer is better",
    bars: bars(
      results
        .filter((result) => result.runtime === runtime && result[test])
        .map((result) => ({
          ...result,
          name: names[result.id],
          id: result.id === "node" ? "node" : "simp",
        })),
      (r) => r[test].median
    ),
  });
  return [
    ["page", "Pages a second"],
    ["json", "JSON responses a second"],
    ["kept", "Reused pages a second"],
  ].flatMap(([test, title]) =>
    ["node", "bun"].map((runtime) => chart(test, title, runtime))
  );
}

const range = (m) => m && `${count(m.low)} to ${count(m.high)}`;
const table = ({ results }) =>
  results.map((result) => ({
    name: result.name,
    packages: result.packages,
    size: result.bytes ? size(result.bytes) : "0",
    startup: `${result.startup.median} ms`,
    page: count(result.page.median),
    pageRange: range(result.page),
    json: count(result.json.median),
    jsonRange: range(result.json),
  }));

export function GET() {
  const ms = (value) => `${value} ms`;
  const simp = node.results.find(({ id }) => id === "simp");
  return {
    body: {
      node: { version: node.version, rows: table(node) },
      bun: { version: bun.version, rows: table(bun) },
      machine: node.machine,
      rounds: node.rounds,
      seconds: node.seconds,
      gzip: count(simp.gzip.median),
      plain: count(simp.page.median),
      blood: { ...blood, charts: bloodCharts(blood) },
      squares: squares(frameworks(node)),
      charts: {
        packages: {
          title: "Packages installed",
          note: "Fewer is better",
          bars: bars(frameworks(node), (r) => r.packages, { least: true }),
        },
        startup: {
          title: "Time from start to first page",
          note: "Shorter is better",
          bars: bars(frameworks(node), (r) => r.startup.median, {
            least: true,
            format: ms,
          }),
        },
        page: {
          title: "Pages a second, on Node",
          note: "Longer is better",
          bars: bars(node.results, (r) => r.page.median),
        },
        json: {
          title: "JSON responses a second, on Node",
          note: "Longer is better",
          bars: bars(node.results, (r) => r.json.median),
        },
        bunPage: {
          title: "Pages a second, on Bun",
          note: "Longer is better",
          bars: bars(bun.results, (r) => r.page.median),
        },
        bunJson: {
          title: "JSON responses a second, on Bun",
          note: "Longer is better",
          bars: bars(bun.results, (r) => r.json.median),
        },
        reuse: {
          title: "Pages a second, on Node",
          note: "Longer is better",
          bars: reuse(node),
        },
        bunReuse: {
          title: "Pages a second, on Bun",
          note: "Longer is better",
          bars: reuse(bun),
        },
      },
    },
  };
}
