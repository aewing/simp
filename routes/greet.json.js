export async function POST(request) {
  const input = await request.json().catch(() => null);
  const name = String(input?.name ?? "").trim();
  if (!name) {
    return { status: 422, body: { error: "Enter a name." } };
  }
  return { status: 201, body: { greeting: `Hello, ${name}!` } };
}
