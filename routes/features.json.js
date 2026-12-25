import { features } from "../data/features.js";

export function GET(request, { query }) {
  const q = (query.q ?? "").toLowerCase();
  return {
    body: {
      features: features.map(({ name, use }) => ({
        name,
        use,
        hidden: !`${name} ${use}`.toLowerCase().includes(q),
      })),
    },
  };
}
