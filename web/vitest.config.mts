import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The tests resolve @/ as the app does (tsconfig.json).
export default defineConfig({
  // Standalone tests have no sign-in store. Built servers use their own defaults.
  test: { env: { LAB_WEB_SIGN_IN: "off" } },
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
});
