// No framework: the same page by hand, as a ceiling for the others.
import { createServer } from "node:http";
import { escapeHtml as e } from "../../../assets/render.js";
import { articles, countView } from "../../articles.js";

const page = () => `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Articles</title>
  </head>
  <body>
    <h1>Articles</h1>
    <p>Page view ${countView()}</p>
    <ul>
      ${articles
        .map(
          ({ slug, title, summary }) => `<li>
        <a href="/article/${e(slug)}">${e(title)}</a>
        <p>${e(summary)}</p>
      </li>`
        )
        .join("")}
    </ul>
  </body>
</html>`;

createServer((req, res) => {
  const json = req.url === "/articles.json";
  res.setHeader("Content-Type", json ? "application/json" : "text/html");
  res.end(json ? JSON.stringify(articles) : page());
}).listen(process.env.PORT);
