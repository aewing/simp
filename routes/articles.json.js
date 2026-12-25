import { articles } from "../data/articles.js";

export function GET() {
  return { body: { articles } };
}
