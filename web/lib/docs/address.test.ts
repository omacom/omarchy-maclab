import { expect, test } from "vitest";
import { docsBase, docsPath, onDocsAddress } from "./address";

test("knows the Docs address, whatever its case, port or final dot", () => {
  for (const host of ["docs.omarchy-mac.org", "DOCS.omarchy-mac.org", "docs.omarchy-mac.org:443", "docs.omarchy-mac.org."]) {
    expect(onDocsAddress(host), host).toBe(true);
  }
  for (const host of ["lab.omarchy-mac.org", "docs.omarchy-mac.org.example.org", "xdocs.omarchy-mac.org", "", null, undefined]) {
    expect(onDocsAddress(host), String(host)).toBe(false);
  }
});

test("shows the pages at the Docs address's root and under /docs elsewhere", () => {
  expect(docsBase("docs.omarchy-mac.org")).toBe("");
  expect(docsBase("127.0.0.1:3000")).toBe("/docs");
  expect(docsPath("/")).toBe("/docs");
  expect(docsPath("/kernels/boot-once")).toBe("/docs/kernels/boot-once");
  expect(docsPath("/search")).toBe("/docs/search");
  expect(docsPath("/_next/static/chunks/a.js")).toBeUndefined();
});
