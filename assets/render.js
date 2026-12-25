/**
 * The template language. The server renders pages with it, and because it is
 * plain JavaScript the browser can too.
 */

const TAGS =
  /<script\b[^]*?<\/script\s*>|{{[#^/]?\s*[\w.[\]-]+\s*}}|{{{\s*[\w.[\]-]+\s*}}}|%(base|slug|title|head|body)%/gi;

const ENTITIES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Turn a template into a list of text and tags. Sections hold lists too. */
export function parse(source) {
  const root = { inner: [] };
  const open = [root];
  let end = 0;
  for (const { 0: tag, index } of source.matchAll(TAGS)) {
    // Scripts are left alone, because HTML escaping is not safe there. They
    // read window.route instead.
    if (tag[0] === "<") continue;
    const type = tag[0] === "%" ? "%" : tag[2];
    const [key] = tag.match(/[\w.[\]-]+/);
    const path = key.split(/[.[\]]+/).filter(Boolean);
    const node = { tag, type, key, path, inner: [] };

    open.at(-1).inner.push(source.slice(end, index));
    end = index + tag.length;
    if (type !== "/") open.at(-1).inner.push(node);
    else if (open.pop().key !== key) throw unbalanced(node);
    if (type === "#" || type === "^") open.push(node);
  }
  if (open.length > 1) throw unbalanced(open.at(-1));
  root.inner.push(source.slice(end));
  return root.inner;
}

const unbalanced = ({ tag }) => new Error(`Unbalanced section: ${tag}`);

/**
 * Fill in {{ keys }} from data and %tokens% from tokens, which must already be
 * safe HTML. The template is either source or the result of parse(source).
 */
export function render(template, data, tokens = {}) {
  const nodes = typeof template === "string" ? parse(template) : template;
  return fill(nodes, { value: data }, tokens);
}

function fill(nodes, scope, tokens) {
  let html = "";
  for (const node of nodes) {
    html += typeof node === "string" ? node : fillTag(node, scope, tokens);
  }
  return html;
}

function fillTag({ tag, type, key, path, inner }, scope, tokens) {
  if (type === "%") return tokens[key] ?? tag;
  const value = lookup(scope, path) ?? "";
  if (type === "{") return String(value);
  if (type !== "#" && type !== "^") return escapeHtml(value);

  const items = Array.isArray(value) ? value : value ? [value] : [];
  if (type === "^") return items.length ? "" : fill(inner, scope, tokens);
  return items
    .map((item) => fill(inner, { value: item, outer: scope }, tokens))
    .join("");
}

/** Follow a path like article.tags[0] from the innermost scope that has it. */
function lookup(scope, [first, ...rest]) {
  if (first === undefined) return scope.value;
  while (scope && !has(scope.value, first)) scope = scope.outer;
  let value = scope?.value[first];
  for (const step of rest) value = has(value, step) ? value[step] : undefined;
  return value;
}

function has(value, step) {
  return value != null && Object.hasOwn(value, step);
}

export function escapeHtml(value) {
  const text = String(value);
  // Most text has nothing to escape, and looking is quicker than replacing.
  if (!/[&<>"']/.test(text)) return text;
  return text.replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

/** Make JSON text safe inside a script element. */
export function scriptJson(json) {
  return json.replaceAll("<", "\\u003c");
}
