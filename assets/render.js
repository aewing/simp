/**
 * The template language. The server renders pages with it, and because it is
 * plain JavaScript the browser can too.
 */

const KEY = String.raw`\s*([\w.[\]-]+)\s*`;
const TAGS = new RegExp(
  [
    String.raw`<script\b[^]*?</script\s*>`,
    String.raw`{{([#^])${KEY}}}([^]*?){{/\s*\2\s*}}`,
    `{{{${KEY}}}}`,
    `{{${KEY}}}`,
    `{{[#^/]${KEY}}}`,
    "%(base|slug|title|head|body)%",
  ].join("|"),
  "gi"
);

const ENTITIES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Fill in {{ keys }} from data and %tokens% from tokens, which must already be
 * safe HTML.
 */
export function render(source, data, tokens = {}) {
  return fill(source, [data], tokens);
}

/**
 * Everything is replaced in a single pass, so rendered values are never
 * themselves treated as template source. Scripts are left alone, because HTML
 * escaping is not safe there; they read window.route instead.
 */
function fill(source, scopes, tokens) {
  return source.replace(
    TAGS,
    (match, kind, section, inner, raw, escaped, unbalanced, token) => {
      if (section) {
        const value = lookup(scopes, section);
        const items = Array.isArray(value) ? value : value ? [value] : [];
        if (kind === "^")
          return items.length ? "" : fill(inner, scopes, tokens);
        return items
          .map((item) => fill(inner, [item, ...scopes], tokens))
          .join("");
      }
      if (unbalanced) throw new Error(`Unbalanced section: ${match}`);
      if (raw) return String(lookup(scopes, raw) ?? "");
      if (escaped) return escapeHtml(lookup(scopes, escaped) ?? "");
      if (token) return tokens[token] ?? match;
      return match;
    }
  );
}

/** Resolve a key like "article.tags[0]" against the innermost scope with it. */
function lookup(scopes, key) {
  if (key === ".") return scopes[0];
  const steps = key.split(/[.[\]]+/).filter(Boolean);
  const has = (value, step) => value != null && Object.hasOwn(value, step);
  return steps.reduce(
    (value, step) => (has(value, step) ? value[step] : undefined),
    scopes.find((scope) => has(scope, steps[0]))
  );
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

/** JSON that is safe inside a script element. */
export function scriptJson(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}
