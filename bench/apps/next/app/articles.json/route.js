import { articles } from "../../../../articles.js";

export const dynamic = "force-dynamic";

export const GET = () => Response.json(articles);
