import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { tokenize } from "../assets/highlight.js";

/** Tokens as "type:text", which is easier to read than offsets. */
const tokens = (source, language) =>
  [...tokenize(source, language)].map(
    ({ type, start, end }) => `${type}:${source.slice(start, end)}`
  );

describe("highlighting", () => {
  test("HTML", () => {
    assert.deepEqual(
      tokens(`<a href="x" hidden>a "b" c</a><!-- c -->`, "html"),
      [
        "keyword:a",
        "name:href",
        `string:"x"`,
        "name:hidden",
        "keyword:a",
        "comment:<!-- c -->",
      ]
    );
  });

  test("simp syntax, alone and inside attributes", () => {
    assert.deepEqual(
      tokens(
        `<!-- @title Hi --><i id="a-{{ b }}">{{{ c }}} %slug%</i>`,
        "html"
      ),
      [
        "simp:<!-- @title Hi -->",
        "keyword:i",
        "name:id",
        `string:"a-{{ b }}"`,
        "simp:{{ b }}",
        "simp:{{{ c }}}",
        "simp:%slug%",
        "keyword:i",
      ]
    );
  });

  test("scripts and styles inside HTML", () => {
    assert.deepEqual(
      tokens(`<style>a { top: 1px; }</style><script>let a;</script>`, "html"),
      [
        "keyword:style",
        "name:top",
        "number:1px",
        "keyword:style",
        "keyword:script",
        "keyword:let",
        "keyword:script",
      ]
    );
  });

  test("JavaScript", () => {
    assert.deepEqual(
      tokens("// a\nconst b = f('c // d', `e`, /[/]g/i) / 2 / h;", "js"),
      [
        "comment:// a",
        "keyword:const",
        "name:f",
        "string:'c // d'",
        "string:`e`",
        "string:/[/]g/i",
        "number:2",
      ]
    );
  });

  test("JSON and shell", () => {
    assert.deepEqual(tokens(`{ "a": ["b", -1.5, true] }`, "json"), [
      `name:"a"`,
      `string:"b"`,
      "number:-1.5",
      "keyword:true",
    ]);
    assert.deepEqual(tokens("npm test # go\ncd x", "sh"), [
      "keyword:npm",
      "comment:# go",
      "keyword:cd",
    ]);
  });

  test("an unknown language is left plain", () => {
    assert.deepEqual(tokens("a", "constructor"), []);
  });
});
