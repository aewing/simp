export const GET = (request, { query: { status = 200, ...headers } }) => ({
  status: Number(status),
  headers,
  body: { text: "text ".repeat(200) },
});

export const PUT = () => Response.error();
