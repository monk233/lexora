import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));
const entries = [
  "index",
  "picker",
  "quicktranslate",
  "chat",
  "notes",
  "capture",
  "longshot",
  "longshot-bar",
  "pin",
  "record-bar",
  "record-click",
  "record-frame",
  "record-preview",
  "record-select",
  "record-start",
  "plate-lab",
];

export default defineConfig(({ command }) => {
  const input: Record<string, string> = {};
  // The smoke page only exists in the dev server; production builds ship the
  // real window entries.
  if (command === "serve") input.smoke = path.resolve(root, "smoke.html");
  for (const entry of entries) input[entry] = path.resolve(root, `${entry}.html`);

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
