import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const web = join(import.meta.dirname, "..");
const design = readFileSync(join(web, "..", "docs", "design", "DESIGN.md"), "utf8");
const stylesheet = readFileSync(join(web, "app", "globals.css"), "utf8");

// The CSS the design gives under "CSS theme".
const theme = /^## CSS theme$[^]*?^```css\n([^]*?)^```$/m.exec(design)?.[1] ?? "";

test("the web's stylesheet is the design's CSS theme, word for word, but for where its fonts come from", () => {
  const head = '@import "tailwindcss";\n';
  expect(theme.startsWith(head)).toBe(true);
  expect(theme).toContain('--font-sans: "Geist",');
  expect(theme).toContain('--font-mono: "Geist Mono",');

  // The families are the font files the web serves, which next/font names.
  const served = theme
    .slice(head.length)
    .replace('--font-sans: "Geist",', "--font-sans: var(--font-geist-sans),")
    .replace('--font-mono: "Geist Mono",', "--font-mono: var(--font-geist-mono),");

  expect(stylesheet.startsWith(head)).toBe(true);
  expect(stylesheet).toContain(served);
  expect(stylesheet.match(/@import "tailwindcss"/g)).toHaveLength(1);
  expect(stylesheet.match(/@custom-variant dark\b/g)).toHaveLength(1);
});
