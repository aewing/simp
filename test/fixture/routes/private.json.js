export function GET(request) {
  const cookie = request.headers.get("cookie");
  return cookie
    ? { body: { name: cookie } }
    : { status: 303, headers: { Location: "/login" } };
}
