import { routes, syntax } from "../data/syntax.js";
import { source } from "../lib/source.js";

export async function GET() {
  return {
    body: {
      routes,
      syntax,
      layout: await source("layout.html"),
      page: await source("routes/article/[slug].html"),
      endpoint: await source("routes/article/[slug].json.js"),
      post: await source("routes/greet.json.js"),
      component: await source("templates/counter.html"),
    },
  };
}
