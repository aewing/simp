export const GET = (request, { slug }) =>
  slug === "nope" ? { status: 404 } : { body: { slug } };
