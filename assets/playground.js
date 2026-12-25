import { highlight } from "./highlight.js";
import { render } from "./render.js";

const [preset, template, data, preview, html, problem] = [
  "preset",
  "template",
  "data",
  "preview",
  "html",
  "problem",
].map((id) => document.getElementById(id));

/** The text you see is a highlighted copy behind a transparent textarea. */
function paint(editor) {
  const code = editor.parentElement.querySelector("code");
  code.textContent = `${editor.value}\n`;
  highlight(code, editor.dataset.language);
}

function update() {
  paint(template);
  paint(data);
  try {
    const result = render(template.value, JSON.parse(data.value));
    html.textContent = result;
    highlight(html, "html");
    preview.srcdoc = `<!DOCTYPE html>
<style>body { font: 16px/1.5 system-ui, sans-serif }</style>${result}`;
    problem.value = "";
  } catch (error) {
    // Keep the last good result on screen while the mistake is fixed.
    const isData = error instanceof SyntaxError;
    problem.value = isData ? `Data: ${error.message}` : error.message;
  }
}

preset.addEventListener("change", () => {
  const chosen = route.data.playground.presets[preset.selectedIndex];
  template.value = chosen.template;
  data.value = chosen.data;
  update();
});
template.addEventListener("input", update);
data.addEventListener("input", update);
update();
