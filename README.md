# simp

A zero dependency sandbox for modern web applications: file-based routes, server
rendering, JSON endpoints and web components, with no install and no build step.

Requires Node 22 or later.

```bash
npm run dev
```

Then open <http://localhost:3000>. `npm run dev` restarts when a script changes;
HTML is read on every request. Set `PORT` and `HOST` to change where it listens.
Use `npm start` to run without watching and `npm test` to run the tests.

## Principles

- **Zero dependencies.** Nothing to install, at runtime or in development.
- **Use the platform.** Web standards first: `Request`, `Response`, custom
  elements, ES modules. No build step.
- **Safe by default.** Data is escaped unless you ask otherwise, and only
  `assets/` and `templates/` are public.
- **Fail loudly.** A mistake in a route is a logged error, not a blank space.
- **Stay small.** The framework is one server file, `simp.js`, and one browser
  file, `assets/common.js`. A feature has to earn its lines.

## Layout

| Path          | Purpose                                               |
| ------------- | ----------------------------------------------------- |
| `routes/`     | Pages (`*.html`) and endpoints (`*.json.js`)          |
| `templates/`  | Reusable HTML and web components                      |
| `assets/`     | Static files, served at `/assets/`                    |
| `layout.html` | Wraps every page: `%title%`, `%head%` and `%body%`    |
| `error.html`  | The error page, given `{{ status }}`, `{{ message }}` |

## Routes

| File                            | Serves                              |
| ------------------------------- | ----------------------------------- |
| `routes/index.html`             | `/`                                 |
| `routes/about.html`             | `/about`                            |
| `routes/article/[slug].html`    | `/article/anything`, `/article/a/b` |
| `routes/index.json.js`          | `/index.json`                       |
| `routes/article/[slug].json.js` | `/article/anything.json`            |

An exact file wins; otherwise the nearest `[slug]` up the tree matches.

## Pages

```html
<!-- @title {{ article.title }} -->
<!-- @template article -->
<!-- @data article /article/%slug%.json -->

<h1>{{ article.title }}</h1>
{{{ article.html }}} {{#article.tags}}<b>{{ name }}</b>{{/article.tags}}
{{^article.tags}}No tags{{/article.tags}}
```

| Syntax                           | Meaning                                       |
| -------------------------------- | --------------------------------------------- |
| `<!-- @title text -->`           | Set the page title                            |
| `<!-- @template name -->`        | Include `templates/name.html`                 |
| `<!-- @data name /path.json -->` | Load an endpoint as `name`                    |
| `%slug%`                         | The part of the path matched by `[slug]`      |
| `{{ key.path[0] }}`              | A value, escaped                              |
| `{{{ key }}}`                    | A value, as raw HTML. Only for HTML you trust |
| `{{#key}}…{{/key}}`              | Repeat for each item, or show if truthy       |
| `{{^key}}…{{/key}}`              | Show if empty or falsy                        |

Inside a repeated section, `{{ . }}` is the item itself.

`@data` calls the endpoint directly, with the page's headers and query string. If
it fails, the page responds with the same status; if it redirects, so does the
page.

`{{ }}` is not filled in inside `<script>`, where HTML escaping would not be safe.
Scripts read `window.route` instead, which holds `path`, `slug`, `query` and
`data`. Pages can use the first three as `{{ route.slug }}` and so on. Everything
loaded with `@data` is sent to the browser, so leave secrets out of it.

## Endpoints

Export a function per HTTP method. It receives a web [`Request`][request] and
returns `{ status, headers, body }`, all optional, or a web
[`Response`][response].

```js
export function GET(request, { slug, query }) {
  return { body: { slug, page: query.page } };
}

export async function POST(request) {
  const form = await request.formData();
  return { status: 303, headers: { Location: `/hello/${form.get("name")}` } };
}
```

[request]: https://developer.mozilla.org/en-US/docs/Web/API/Request
[response]: https://developer.mozilla.org/en-US/docs/Web/API/Response

## Components

`assets/common.js` adds two helpers.

`$component(tag, templateId, options)` defines a custom element from a
`<template>`. The options are `observedAttributes`, `onInit(el)`, `onMount(el)`,
`onChange(el, name, oldValue, newValue)` and `onDestroy(el)`. `el.shadow(selector)`
queries the shadow root.

`$el(tag, children, attributes)` creates an element. Children are nodes or
strings, and strings are always text.

See `templates/` for examples.
