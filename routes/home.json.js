import { source } from "../lib/source.js";

const FILES = [
  ["simp.js", "Routes, pages, endpoints and static files"],
  ["serve.js", "The HTTP server, for Node and for Bun"],
  ["assets/render.js", "The template language, for the server or the browser"],
];

export async function GET() {
  const server = await Promise.all(
    FILES.map(async ([name, about]) => {
      const { file, code } = await source(name);
      return { file, code, about, lines: code.split("\n").length };
    })
  );
  return {
    body: {
      server,
      lines: server.reduce((total, { lines }) => total + lines, 0),
      page: await source("routes/article/[slug].html"),
      endpoint: await source("routes/article/[slug].json.js"),
    },
  };
}
