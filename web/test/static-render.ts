// A page's parts rendered as the server sends them, read back as a document,
// and checked with axe.

import axe from "axe-core";
import { JSDOM } from "jsdom";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

export function render(node: ReactNode) {
  const html = renderToStaticMarkup(node);
  const { window } = new JSDOM(`<!doctype html><html lang="en"><head><title>t</title></head><body><main>${html}</main></body></html>`, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  return { html, window, document: window.document, text: window.document.body.textContent ?? "" };
}

// What axe finds wrong in a rendered document, by rule and element. Contrast
// needs the stylesheet and a browser's layout, which these documents do not
// have: it waits for the browser checks of every page (ticket 163).
export async function axeViolations(window: JSDOM["window"]): Promise<string[]> {
  window.eval(axe.source);
  const result = await (window as unknown as { axe: typeof axe }).axe.run(window.document, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    rules: { "color-contrast": { enabled: false } },
  });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`);
}
