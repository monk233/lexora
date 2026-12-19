import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));
const manifestPath = path.resolve(root, "..", "scripts", "r2-manifest.json");
const allowed = [
  "index",
  "picker",
  "quicktranslate",
  "capture",
  "longshot",
  "longshot-bar",
  "pin",
];

function readManifest(): string[] {
  const entries = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  if (!Array.isArray(entries)) throw new Error("r2-manifest.json 必须是入口名数组");
  for (const entry of entries) {
    if (typeof entry !== "string" || !allowed.includes(entry)) {
      throw new Error(`r2-manifest.json 含未知入口: ${JSON.stringify(entry)}`);
    }
    if (!existsSync(path.resolve(root, `${entry}.html`))) {
      throw new Error(`缺少 frontend/${entry}.html`);
    }
  }
  return entries as string[];
}

export default defineConfig(({ command }) => {
  const entries = readManifest();
  const input: Record<string, string> = {};
  // The smoke page proves the new toolchain in P0 and stays available through
  // `vite serve`. Once real entries are migrated, production builds contain
  // only those entries and the smoke page never enters the shipped dist.
  if (command === "serve" || entries.length === 0) {
    input.smoke = path.resolve(root, "smoke.html");
  }
  for (const entry of entries) input[entry] = path.resolve(root, `${entry}.html`);
  if (Object.keys(input).length === 0) throw new Error("没有可构建的前端入口");

  return {
    root,
    plugins: [react()],
    resolve: { alias: { "@": path.resolve(root, "src") } },
    css: { postcss: path.resolve(root, "postcss.config.cjs") },
    server: { port: 5173, strictPort: true },
    build: {
      outDir: path.resolve(root, ".vite-out"),
      emptyOutDir: true,
      target: "chrome110",
      rollupOptions: { input },
    },
  };
});
