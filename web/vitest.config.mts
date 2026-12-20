import { defineConfig } from "vitest/config";

// The tests resolve the app's own imports, @/..., as Next does: from tsconfig.json.
export default defineConfig({
  resolve: { tsconfigPaths: true },
});
