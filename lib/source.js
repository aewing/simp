import { readFile } from "node:fs/promises";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");

/** Read one of this site's own files, so that examples show the real thing. */
export async function source(file) {
  const code = await readFile(path.join(root, file), "utf8");
  return {
    file,
    language: path.extname(file).slice(1),
    code: code.trimEnd(),
  };
}

export function sources(...files) {
  return Promise.all(files.map(source));
}
