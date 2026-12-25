let count = 0;

const HEADERS = {
  shared: { "Cache-Control": "s-maxage=1" },
  private: { "Cache-Control": "private, s-maxage=1" },
  cookie: { "Cache-Control": "s-maxage=1", "Set-Cookie": "a=1" },
  vary: { "Cache-Control": "s-maxage=1", Vary: "Cookie" },
};

export const GET = (request, { query }) => {
  const { as = "shared", web } = query;
  const body = { q: query.q, count: ++count };
  const headers = HEADERS[as];
  if (web) return new Response(JSON.stringify(body), { headers });
  return { body, headers };
};

export const POST = GET;
