import axe from "axe-core";
import { JSDOM } from "jsdom";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, vi } from "vitest";
import { refusedStyles } from "@/test/served-styles";

// A router that goes nowhere, for components that ask for one.
export const router = () =>
  ({
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
  }) as Partial<AppRouterInstance> as AppRouterInstance;

type Page = (props: never) => Promise<ReactNode>;
export type Ask = { params?: Record<string, string>; search?: Record<string, string> };

// The page as a reader's browser gets it: its markup in a document.
export async function render(page: Page, { params = {}, search = {} }: Ask = {}) {
  const tree = await page({ params: Promise.resolve(params), searchParams: Promise.resolve(search) } as never);
  return shown(tree);
}

export function shown(tree: ReactNode) {
  const html = renderToStaticMarkup(<AppRouterContext.Provider value={router()}>{tree}</AppRouterContext.Provider>);
  // No page is served with a style the production policy refuses.
  expect(refusedStyles(html)).toEqual([]);
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><head><title>Results</title></head><body><main>${html}</main></body></html>`,
    { runScripts: "outside-only", pretendToBeVisual: true },
  );
  return { dom, document: dom.window.document, html, text: dom.window.document.body.textContent ?? "" };
}

// Whether the page answers "not found", as labd does to a viewer it shows
// nothing to.
export async function notFound(page: Page, ask: Ask = {}) {
  await expect(page({ params: Promise.resolve(ask.params ?? {}), searchParams: Promise.resolve(ask.search ?? {}) } as never)).rejects.toMatchObject({
    digest: expect.stringMatching(/;404$/),
  });
}

export async function violations(dom: JSDOM) {
  dom.window.eval(axe.source);
  const result = await (dom.window as unknown as { axe: typeof axe }).axe.run(dom.window.document, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    // jsdom draws nothing, so it cannot say what colour a word is on.
    rules: { "color-contrast": { enabled: false } },
  });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(" | ")}`);
}
