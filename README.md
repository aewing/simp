<img src="assets/chili.svg" alt="Chili, a black and white Staffy, smiling" width="160" height="160" />

# simp

A web framework small enough to read. simp turns a folder of HTML into a website,
with file-based routes, server rendering, JSON endpoints and web components. It
has no dependencies and no build step.

**[Guide](https://aewing.github.io/simp/guide)** ·
**[Examples](https://aewing.github.io/simp/examples)** ·
**[Playground](https://aewing.github.io/simp/playground)** ·
**[Benchmarks](https://aewing.github.io/simp/benchmarks)**

## Start

With Node 22 or later, there is nothing to install.

```bash
git clone https://github.com/aewing/simp
cd simp
npm run dev
```

It runs on [Bun](https://bun.sh) too:

```bash
bun --watch index.js
```

Then open <http://localhost:3000>. The site you see is the one linked above,
guide included, and its source is in this repository.

## A page

`routes/article/[slug].html` serves `/article/anything`:

```html
<!-- @title {{ article.title }} -->
<!-- @data article /article/%slug%.json -->

<h1>{{ article.title }}</h1>
{{#article.body}}
<p>{{ . }}</p>
{{/article.body}}
```

`routes/article/[slug].json.js` supplies the data:

```js
import { articles } from "../../data/articles.js";

export function GET(request, { slug }) {
  const article = articles.find((article) => article.slug === slug);
  return article
    ? { body: article }
    : { status: 404, body: { error: "Not Found" } };
}
```

## Principles

- **Zero dependencies.** Nothing to install, at runtime or in development.
- **Use the platform.** Web standards first: `Request`, `Response`, custom
  elements, ES modules. No build step.
- **Safe by default.** Data is escaped unless you ask otherwise, and only
  `assets/` and `templates/` are public.
- **Fail loudly.** A mistake in a route is a logged error, not a blank space, and
  a broken link stops the export.
- **Stay small.** You should be able to read the whole framework in one sitting.
  A feature has to earn its lines.
- **Show the real thing.** Examples display the files they run, so they cannot
  drift.

## What is where

The framework is six files:

| File               | Purpose                                              |
| ------------------ | ---------------------------------------------------- |
| `simp.js`          | Routes, pages, endpoints and static files            |
| `serve.js`         | The HTTP server, for Node and for Bun                |
| `assets/render.js` | The template language, for the server or the browser |
| `assets/common.js` | `$component` and `$el`, for the browser              |
| `export.js`        | Saves a site as static files                         |
| `index.js`         | Starts the server                                    |

[`blood/`](blood) is an experiment, which nothing else needs: a native server that
answers up to four times as fast.

Everything else is the site: `routes/`, `templates/`, `assets/`, `data/`, `lib/`,
`layout.html` and `error.html`. Replace it with your own.

## License

[MIT](LICENSE)

The site is set in Dela Gothic One, Atkinson Hyperlegible Next and Atkinson
Hyperlegible Mono, under the SIL Open Font License
([Dela Gothic](assets/dela-gothic-one.txt),
[Atkinson Hyperlegible](assets/atkinson-hyperlegible.txt)).
