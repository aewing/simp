import path from "node:path";

// The shared articles sit outside this app.
const root = path.join(import.meta.dirname, "../..");

export default { turbopack: { root }, outputFileTracingRoot: root };
