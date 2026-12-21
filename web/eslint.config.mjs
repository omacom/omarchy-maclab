import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "next-env.d.ts"]),
  ...["link", "form", "other"].map((component) => ({
    ...(component === "other"
      ? { ignores: ["components/link.tsx", "components/form.tsx"] }
      : { files: [`components/${component}.tsx`] }),
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...["link", "form"].filter(name => name !== component).map(name => ({
              name: `next/${name}`,
              message: `Use @/components/${name} to prevent preloading.`,
            })),
            { name: "cn", message: "Take cn from @/lib/utils: that one knows the design's type scale." },
          ],
        },
      ],
    },
  })),
]);
