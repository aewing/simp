export const articles = [
  {
    slug: "hello-world",
    title: "Hello, world!",
    summary: "One file and one endpoint make every article on this site.",
    body: [
      "This page is routes/article/[slug].html. The [slug] in its name matches whatever comes after /article/ in the address, so one file serves every article.",
      "Its @data tag asks routes/article/[slug].json.js for the article with that slug. When there is no such article the endpoint answers 404, and so does the page.",
    ],
  },
  {
    slug: "escaping",
    title: "Data is <em>text</em>",
    summary: "Values are escaped, so <script>alert(1)</script> is only text.",
    body: [
      "The title of this article contains an <em> tag, and you can see it. Double braces escape whatever they print, so a value can never add markup to your page.",
      "When you do have HTML that you trust, three braces print it as it is.",
      "Inside a <script> nothing is filled in at all, because escaping for HTML does not make a value safe in JavaScript. Scripts read window.route.data instead.",
    ],
  },
  {
    slug: "static-export",
    title: "The same site without a server",
    summary:
      "Follow every link, save every page, and host the folder anywhere.",
    body: [
      "Running npm run export starts at the homepage, follows each link and saves what it finds. The result is a folder of plain files that any static host can serve.",
      "Endpoints that answer GET are saved too, as JSON files, so scripts can still fetch them. Anything that needs to run code for each request, like a form that posts, needs the real server.",
      "A link that does not work stops the export, so a broken link never gets published.",
    ],
  },
];
