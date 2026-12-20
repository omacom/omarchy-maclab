import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The tests resolve @/ as the app does (tsconfig.json).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
});
