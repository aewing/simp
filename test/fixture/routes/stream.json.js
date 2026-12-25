import { setTimeout } from "node:timers/promises";

export function GET() {
  const body = new ReadableStream({
    async start(controller) {
      for (let i = 0; i < 3; i++) {
        controller.enqueue(new TextEncoder().encode(`${i}`));
        await setTimeout(20);
      }
      controller.close();
    },
  });
  return new Response(body);
}
