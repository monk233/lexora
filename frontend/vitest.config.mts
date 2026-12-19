import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  plugins: [react()],
  resolve: { alias: { "@": path.resolve(root, "src") } },
  test: {
    environment: "jsdom",
    globals: true,
    css: true,
    setupFiles: [path.resolve(root, "src/test/setup.ts")],
    include: ["src/**/*.test.{ts,tsx}"],
    server: { deps: { inline: [/@rare-ui\/core/, /ldrs/] } },
  },
});
