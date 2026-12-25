import { presets } from "../data/presets.js";

export function GET() {
  return {
    body: {
      presets: presets.map(({ data, ...preset }) => ({
        ...preset,
        data: JSON.stringify(data, null, 2),
      })),
    },
  };
}
