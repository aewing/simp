import { highlight } from "./highlight.js";

const root = document.documentElement;

// Highlight every code sample.
for (const code of document.querySelectorAll('code[class^="language-"]')) {
  highlight(code, code.className.replace("language-", ""));
}

// Offer to copy the ones with a caption.
if (navigator.clipboard) {
  for (const figure of document.querySelectorAll("figure.source")) {
    const button = $el("button", "Copy", { type: "button" });
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(
        figure.querySelector("code").textContent
      );
      button.textContent = "Copied";
      setTimeout(() => (button.textContent = "Copy"), 2000);
    });
    figure.querySelector("figcaption").append(button);
  }
}

// Mark the current page in the navigation.
for (const link of document.querySelectorAll(".site-header nav a")) {
  if (link.pathname === location.pathname) link.ariaCurrent = "page";
}

// Switch theme, and go back to following the system when the two agree.
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const toggle = document.getElementById("theme");
toggle.hidden = false;
toggle.addEventListener("click", () => {
  const system = systemDark.matches ? "dark" : "light";
  const next = (root.dataset.theme || system) === "dark" ? "light" : "dark";
  root.dataset.theme = next === system ? "" : next;
  localStorage.theme = root.dataset.theme;
});
