export async function POST(request) {
  const { name = "" } = await request.json();
  if (!name.trim()) {
    return { status: 422, body: { error: "Enter a name." } };
  }
  return { status: 201, body: { greeting: `Hello, ${name.trim()}!` } };
}
