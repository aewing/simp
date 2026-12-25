/** The content every app serves. Titles need escaping, as real ones do. */
export const articles = Array.from({ length: 20 }, (_, i) => ({
  slug: `article-${i + 1}`,
  title: `Tips & tricks <${i + 1}>`,
  summary: `Article ${i + 1} explains one idea, shows it working, and says when not to use it.`,
}));

/** Printed on the page, so that no two responses are the same and none can be reused. */
let views = 0;
export const countView = () => ++views;
