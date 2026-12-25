export const GET = () => new Response("raw", { headers: { "X-Raw": "yes" } });

export async function POST(request) {
  return { status: 201, body: await request.json() };
}

const remove = () => ({ status: 204 });
export { remove as DELETE };
