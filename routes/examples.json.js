import { sources } from "../lib/source.js";

export async function GET() {
  return {
    body: {
      list: await sources(
        "templates/demos/list.html",
        "routes/articles.json.js"
      ),
      slug: await sources(
        "templates/demos/slug.html",
        "routes/hello/[slug].html"
      ),
      search: await sources(
        "templates/demos/search.html",
        "routes/features.json.js"
      ),
      component: await sources(
        "templates/demos/component.html",
        "templates/counter.html"
      ),
      client: await sources("templates/demos/client.html"),
      endpoint: await sources(
        "templates/demos/endpoint.html",
        "routes/greet.json.js"
      ),
    },
  };
}
