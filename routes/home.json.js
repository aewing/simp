import { source, sources } from "../lib/source.js";

export async function GET() {
  const server = await sources("simp.js", "serve.js", "assets/render.js");
  return {
    body: {
      server,
      lines: server
        .map(({ code }) => code.split("\n").length)
        .reduce((total, lines) => total + lines),
      page: await source("routes/article/[slug].html"),
      endpoint: await source("routes/article/[slug].json.js"),
    },
  };
}
