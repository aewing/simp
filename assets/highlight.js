/**
 * Syntax highlighting with the CSS Custom Highlight API: it paints ranges of the
 * existing text, so the code stays one plain text node. Browsers without the API
 * show the code uncolored.
 */

const SIMP =
  /<!--\s*@(?:template|data|title)\b.*?-->|{{[^]*?}}}?|%(?:base|slug|title|head|body)%/g;

const QUOTED = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;

/** Named groups are token types, unless they name another grammar. */
const GRAMMARS = {
  html: grammar({
    simp: SIMP.source,
    comment: "<!--[^]*?-->|<!doctype[^>]*>",
    js: String.raw`(?<=<script\b[^>]*>)[^]+?(?=</script)`,
    css: String.raw`(?<=<style\b[^>]*>)[^]+?(?=</style)`,
    string: `(?<=<[a-z][^<>]*=)(?:"[^"]*"|'[^']*')`,
    keyword: String.raw`(?<=</?)[a-z][\w-]*`,
    name: String.raw`(?<=<[a-z][^<>]*\s)[a-z][\w:-]*(?=[\s=/>])`,
  }),
  css: grammar({
    comment: String.raw`/\*[^]*?\*/`,
    string: QUOTED,
    keyword: String.raw`@[\w-]+|::?[a-z][\w-]*`,
    name: String.raw`[\w-]+(?=:\s)|--[\w-]+`,
    number: String.raw`#[\da-f]{3,8}\b|(?<![\w-])-?\d*\.?\d+(?:%|[a-z]+)?`,
  }),
  js: grammar({
    comment: String.raw`//.*|/\*[^]*?\*/`,
    string: [
      QUOTED,
      "`(?:\\\\.|[^`\\\\])*`",
      String.raw`(?<=[(=,:]\s*)/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+/\w*`,
    ].join("|"),
    keyword: String.raw`\b(?:as|async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|from|function|if|import|in|instanceof|let|new|null|of|return|static|super|switch|this|throw|true|try|typeof|undefined|while|yield)\b`,
    number: String.raw`\b\d[\w.]*`,
    name: String.raw`[\w$]+(?=\()`,
  }),
  json: grammar({
    name: String.raw`"(?:\\.|[^"\\])*"(?=\s*:)`,
    string: String.raw`"(?:\\.|[^"\\])*"`,
    keyword: "true|false|null",
    number: String.raw`-?\d[\d.eE+-]*`,
  }),
  sh: grammar({
    comment: "#.*",
    keyword: String.raw`^\w+`,
  }),
};

function grammar(types) {
  const groups = Object.entries(types).map(
    ([type, pattern]) => `(?<${type}>${pattern})`
  );
  return new RegExp(groups.join("|"), "gim");
}

/** Yield { type, start, end } for each token, in order. */
export function* tokenize(source, language, offset = 0) {
  if (!Object.hasOwn(GRAMMARS, language)) return;
  for (const match of source.matchAll(GRAMMARS[language])) {
    const [text] = match;
    const start = offset + match.index;
    const type = Object.keys(match.groups).find((name) => match.groups[name]);
    if (Object.hasOwn(GRAMMARS, type)) {
      yield* tokenize(text, type, start);
      continue;
    }
    yield { type, start, end: start + text.length };
    if (language === "html" && type === "string") {
      for (const { index, 0: tag } of text.matchAll(SIMP)) {
        const inner = start + index;
        yield { type: "simp", start: inner, end: inner + tag.length };
      }
    }
  }
}

const painted = new WeakMap();

/** Highlight an element's text. Call it again after the text changes. */
export function highlight(element, language) {
  if (!globalThis.CSS?.highlights) return;
  // Someone who has chosen their own colors gets those.
  if (matchMedia("(forced-colors: active)").matches) return;
  for (const [type, range] of painted.get(element) ?? []) {
    CSS.highlights.get(type).delete(range);
  }
  element.normalize();
  const node = element.firstChild;
  if (!node) return;

  const ranges = [];
  for (const { type, start, end } of tokenize(node.data, language)) {
    if (!CSS.highlights.has(type)) {
      const layer = new Highlight();
      if (type === "simp") layer.priority = 1;
      CSS.highlights.set(type, layer);
    }
    const range = new StaticRange({
      startContainer: node,
      startOffset: start,
      endContainer: node,
      endOffset: end,
    });
    CSS.highlights.get(type).add(range);
    ranges.push([type, range]);
  }
  painted.set(element, ranges);
}
