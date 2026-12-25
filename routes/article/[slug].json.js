import { articles } from "../../data/articles.js";

export function GET(request, { slug }) {
  const article = articles.find((article) => article.slug === slug);
  return article
    ? { body: article }
    : { status: 404, body: { error: "Not Found" } };
}
