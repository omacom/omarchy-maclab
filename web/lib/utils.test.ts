import { expect, test } from "vitest";
import { cn } from "./utils";

test("a size of the design's type scale stays beside a colour", () => {
  expect(cn("text-ui", "text-brand")).toBe("text-ui text-brand");
  expect(cn("text-caption text-muted-foreground", "text-ink-secondary")).toBe(
    "text-caption text-ink-secondary",
  );
});

test("of two sizes of the type scale the later one wins", () => {
  for (const size of [
    "article-title",
    "page-title",
    "stat",
    "section",
    "panel",
    "article",
    "ui",
    "id",
    "caption",
    "data",
    "axis",
  ]) {
    expect(cn("text-ui", `text-${size}`)).toBe(`text-${size}`);
    expect(cn(`text-${size}`, "text-ui")).toBe("text-ui");
  }
});
