export async function POST(request) {
  const copy = new Request(request.clone());
  return {
    body: {
      real: request instanceof Request,
      url: new URL(request.url).pathname,
      header: request.headers.get("x-test"),
      copy: [copy.method, copy.headers.get("x-test"), await copy.text()],
      clone: await request.clone().text(),
      aborted: request.signal.aborted,
    },
  };
}
