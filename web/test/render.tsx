// A page's parts drawn into the document of a test that runs under jsdom
// (`// @vitest-environment jsdom` at its top), as a browser would show them,
// and checked with axe.

import axe from "axe-core";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, vi } from "vitest";

// React acts on what a test does in the document.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A part that asks the router to fetch the page again, or to go to another,
// asks these.
export const refreshed = vi.fn();
export const pushed = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshed, push: pushed, replace: vi.fn() }),
}));

let roots: Root[] = [];

afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
  refreshed.mockClear();
  pushed.mockClear();
});

export function render(ui: ReactNode): HTMLElement {
  const place = document.createElement("main");
  document.body.append(place);
  const root = createRoot(place);
  roots.push(root);
  act(() => root.render(ui));
  return place;
}

// The text of the page, with its spaces as a reader hears them.
export function text(of: Element = document.body): string {
  return (of.textContent ?? "").replace(/\s+/g, " ").trim();
}

export function button(name: string | RegExp, within: Element = document.body): HTMLButtonElement {
  const found = [...within.querySelectorAll("button")].filter((b) =>
    typeof name === "string" ? text(b) === name || b.getAttribute("aria-label") === name : name.test(text(b)),
  );
  if (found.length !== 1) throw new Error(`${found.length} buttons named ${name}: ${found.map((b) => text(b)).join(", ")}`);
  return found[0] as HTMLButtonElement;
}

export async function press(b: HTMLButtonElement) {
  await act(async () => {
    b.click();
  });
}

// Types into a field as a person does: React hears it.
export async function type(field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  const proto = Object.getPrototypeOf(field);
  const set = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  await act(async () => {
    set?.call(field, value);
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

export async function check(box: HTMLInputElement) {
  await act(async () => {
    box.click();
  });
}

// axe finds nothing wrong. Colour contrast is the design's (docs/design/DESIGN.md
// "Contrast"), which jsdom cannot draw.
export async function passesAxe(of: Element = document.body) {
  const found = await axe.run(of, { rules: { "color-contrast": { enabled: false } } });
  expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`)).toEqual([]);
}
