import { articles } from "../../../../articles.js";

export const GET = () => Response.json(articles);
