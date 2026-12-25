import { articles, countView } from "../../../articles.js";

export const GET = () => ({ body: { articles, view: countView() } });
