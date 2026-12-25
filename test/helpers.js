import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";

export const root = path.join(import.meta.dirname, "fixture");

/** Run fn with console.error captured, returning what was logged. */
export async function logged(fn) {
  const error = mock.method(console, "error", () => {});
  try {
    await fn();
    return error.mock.calls.map((call) => call.arguments.join(" ")).join("\n");
  } finally {
    error.mock.restore();
  }
}

/** Run fn with a copy of the fixture that it can change. */
export async function withCopy(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "simp-"));
  try {
    await cp(root, dir, { recursive: true });
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true });
  }
}
