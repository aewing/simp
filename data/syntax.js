export const syntax = [
  { code: "<!-- @title text -->", meaning: "Sets the page title" },
  {
    code: "<!-- @template name -->",
    meaning: "Includes templates/name.html, which can include others",
  },
  {
    code: "<!-- @data name /path.json -->",
    meaning: "Loads an endpoint and calls the result name",
  },
  { code: "%slug%", meaning: "The part of the address that [slug] matched" },
  { code: "{{ key.path[0] }}", meaning: "A value, escaped" },
  {
    code: "{{{ key }}}",
    meaning: "A value as raw HTML, for HTML that you trust",
  },
  {
    code: "{{#key}}…{{/key}}",
    meaning: "Repeats for each item in a list, or shows once if truthy",
  },
  {
    code: "{{^key}}…{{/key}}",
    meaning: "Shows if the value is empty, false or missing",
  },
  { code: "{{ . }}", meaning: "The current item in a list of plain values" },
];

export const routes = [
  { file: "routes/index.html", serves: "/" },
  { file: "routes/about.html", serves: "/about" },
  { file: "routes/article/[slug].html", serves: "/article/anything" },
  { file: "routes/articles.json.js", serves: "/articles.json" },
  {
    file: "routes/article/[slug].json.js",
    serves: "/article/anything.json",
  },
  { file: "assets/logo.svg", serves: "/assets/logo.svg" },
];
