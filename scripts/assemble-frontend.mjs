// Assemble the runnable frontend while legacy and React entries coexist.
//
// scripts/r2-manifest.json lists the entry names that have passed their R2
// parity gates. Vite builds those entries into frontend/.vite-out; the legacy
// web/ tree is copied to frontend/dist first, then migrated entry HTML and
// hashed assets overlay it. With an empty manifest the result is exactly the
// legacy site, so an app built at any point during the migration still runs.
import {
  copyFileSync,
  cpSync,
  existsSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(root, "web");
const frontendDir = path.join(root, "frontend");
const distDir = path.join(frontendDir, "dist");
const viteOutDir = path.join(frontendDir, ".vite-out");
const manifestPath = path.join(root, "scripts", "r2-manifest.json");
const allowed = [
  "index",
  "picker",
  "quicktranslate",
  "capture",
  "longshot",
  "longshot-bar",
  "pin",
];

function readManifest() {
  let value;
  try {
    value = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`无法读取 ${manifestPath}: ${error.message}`);
  }
  if (!Array.isArray(value)) throw new Error("r2-manifest.json 必须是入口名数组");
  for (const entry of value) {
    if (typeof entry !== "string" || !allowed.includes(entry)) {
      throw new Error(`r2-manifest.json 含未知入口: ${JSON.stringify(entry)}`);
    }
    if (!existsSync(path.join(frontendDir, `${entry}.html`))) {
      throw new Error(`r2-manifest.json 指定了 ${entry}，但 frontend/${entry}.html 不存在`);
    }
  }
  if (new Set(value).size !== value.length) throw new Error("r2-manifest.json 含重复入口");
  return value;
}

const manifest = readManifest();
const { build } = await import("vite");
await build({ configFile: path.join(frontendDir, "vite.config.mts"), mode: "production" });

if (!existsSync(path.join(viteOutDir, "assets")) && manifest.length > 0) {
  throw new Error("Vite 没有生成预期的入口资源");
}

rmSync(distDir, { recursive: true, force: true });
cpSync(webDir, distDir, { recursive: true });

if (manifest.length > 0) {
  cpSync(path.join(viteOutDir, "assets"), path.join(distDir, "assets"), { recursive: true });
  for (const entry of manifest) {
    const built = path.join(viteOutDir, `${entry}.html`);
    if (!existsSync(built)) throw new Error(`Vite 没有生成 ${entry}.html`);
    copyFileSync(built, path.join(distDir, `${entry}.html`));
  }
}

console.log(
  `[r2/frontend] legacy copy + ${manifest.length} React entr${manifest.length === 1 ? "y" : "ies"}: ${manifest.join(", ") || "none"} -> frontend/dist`
);
