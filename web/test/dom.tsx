// Rendering for the Builds, People, Releases, Boot and candidate pages' tests:
// a component in the document of jsdom, and the person's presses and typing,
// each waited out as React would.

import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export async function render(element: ReactElement) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    rerender: (next: ReactElement) => act(async () => root.render(next)),
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

// The markup of a component as the server sends it.
export const markup = (element: ReactElement) => renderToStaticMarkup(element);

export async function press(button: Element | null | undefined) {
  if (!(button instanceof HTMLElement)) throw new Error("nothing to press");
  await act(async () => button.click());
}

export async function type(input: Element | null | undefined, value: string) {
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) throw new Error("nothing to type into");
  const proto = Object.getPrototypeOf(input) as object;
  const set = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  await act(async () => {
    set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

// The button, link or field whose own text or label is this.
export function byText(root: ParentNode, selector: string, text: string | RegExp): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>(selector)].find((el) => {
    const said = el.getAttribute("aria-label") ?? el.textContent ?? "";
    return typeof text === "string" ? said.trim() === text : text.test(said);
  });
}

// What a press brings once labd's stand-in has read its fixtures: the
// element, waited for.
export async function soon<T>(find: () => T | null | undefined): Promise<T> {
  let got: T | null | undefined;
  await vi.waitFor(() => {
    got = find();
    if (got === null || got === undefined) throw new Error("not there yet");
  });
  return got as T;
}
