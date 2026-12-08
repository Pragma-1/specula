// Copies the static assets next to the standalone server, the same way the image is built,
// so `npm start` (node .next/standalone/server.js) serves CSS, JS, icons and fonts.
import { cpSync, existsSync, rmSync } from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
const standalone = path.join(root, ".next/standalone")
if (!existsSync(standalone)) {
  console.error("No standalone build found. Run `npm run build` first.")
  process.exit(1)
}
for (const [from, to] of [
  [".next/static", ".next/static"],
  ["public", "public"],
]) {
  const dest = path.join(standalone, to)
  rmSync(dest, { recursive: true, force: true })
  if (existsSync(path.join(root, from))) cpSync(path.join(root, from), dest, { recursive: true })
}
console.log("Static assets copied into .next/standalone")
