import { articles, countView } from "../../../articles.js";

// The same page as the others make, but simp may send it again for a minute.
export const GET = () => ({
  body: { articles, view: countView() },
  headers: { "Cache-Control": "s-maxage=60" },
});
