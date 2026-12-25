import { articles, countView } from "../../../articles.js";

// Render on every request, like the other apps.
export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <>
      <h1>Articles</h1>
      <p>Page view {countView()}</p>
      <ul>
        {articles.map(({ slug, title, summary }) => (
          <li key={slug}>
            <a href={`/article/${slug}`}>{title}</a>
            <p>{summary}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
