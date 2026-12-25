import { Hono } from "hono";
import { html } from "hono/html";
import { articles, countView } from "../../articles.js";

const app = new Hono();
app.get("/", (c) =>
  c.html(
    html`<!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>Articles</title>
        </head>
        <body>
          <h1>Articles</h1>
          <p>Page view ${countView()}</p>
          <ul>
            ${articles.map(
              ({ slug, title, summary }) =>
                html`<li>
                  <a href="/article/${slug}">${title}</a>
                  <p>${summary}</p>
                </li>`
            )}
          </ul>
        </body>
      </html>`
  )
);
app.get("/articles.json", (c) => c.json(articles));

const port = Number(process.env.PORT);
if (process.versions.bun) {
  Bun.serve({ port, fetch: app.fetch });
} else {
  const { serve } = await import("@hono/node-server");
  serve({ port, fetch: app.fetch });
}
