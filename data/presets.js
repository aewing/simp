export const presets = [
  {
    name: "List",
    template: `<h1>{{ title }}</h1>
<ul>
  {{#dogs}}
  <li>{{ name }}, {{ age }}</li>
  {{/dogs}}
</ul>`,
    data: {
      title: "At the park",
      dogs: [
        { name: "Biscuit", age: 4 },
        { name: "Olive", age: 9 },
      ],
    },
  },
  {
    name: "Empty state",
    template: `<h1>Inbox</h1>
{{#messages}}
<p><b>{{ from }}</b> {{ text }}</p>
{{/messages}}
{{^messages}}
<p>No messages.</p>
{{/messages}}`,
    data: { messages: [] },
  },
  {
    name: "Escaping",
    template: `<p>Escaped: {{ comment }}</p>
<p>Raw: {{{ comment }}}</p>`,
    data: { comment: "<mark>Nice site!</mark>" },
  },
];
