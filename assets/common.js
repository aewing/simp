/**
 * Create an element. Children are nodes or strings, and strings become text,
 * never markup.
 */
window.$el = (tag = "div", children = [], attributes = {}) => {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    el.setAttribute(name, value);
  }
  el.append(...[children].flat().filter((child) => child != null));
  return el;
};

/**
 * Define a custom element from a <template>. Defining a tag twice is a no-op, so
 * templates can be included wherever they are needed.
 */
window.$component = (
  tag,
  templateId,
  { observedAttributes = [], onInit, onMount, onChange, onDestroy } = {}
) => {
  if (customElements.get(tag)) return;
  const template = document.getElementById(templateId);
  if (!template) throw new Error(`Template not found: #${templateId}`);

  customElements.define(
    tag,
    class extends HTMLElement {
      static observedAttributes = observedAttributes;

      constructor() {
        super();
        this.attachShadow({ mode: "open" }).append(
          document.importNode(template.content, true)
        );
        onInit?.(this);
      }

      connectedCallback() {
        onMount?.(this);
      }

      attributeChangedCallback(name, oldValue, newValue) {
        onChange?.(this, name, oldValue, newValue);
      }

      disconnectedCallback() {
        onDestroy?.(this);
      }

      shadow(selector) {
        return this.shadowRoot.querySelector(selector);
      }
    }
  );
};
