// Build the React multi-page frontend and materialize it in frontend/dist for
// Tauri. All legacy web/ pages have been retired; Vite's HTML entries are the
// single source of truth for windows.
import { cpSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const frontendDir = path.join(root, "frontend");
const distDir = path.join(frontendDir, "dist");
const viteOutDir = path.join(frontendDir, ".vite-out");
const { build } = await import("vite");

await build({ configFile: path.join(frontendDir, "vite.config.mts"), mode: "production" });
if (!existsSync(viteOutDir)) throw new Error("Vite 没有生成 frontend/.vite-out");
rmSync(distDir, { recursive: true, force: true });
cpSync(viteOutDir, distDir, { recursive: true });
console.log("[frontend] Vite multi-page build -> frontend/dist");
