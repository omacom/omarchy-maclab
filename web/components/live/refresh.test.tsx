// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RefreshWhileVisible } from "@/components/live/refresh";

// A page that follows labd asks again every 60 s while it is seen, and at
// once when it is seen again after being hidden.

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let visibility: DocumentVisibilityState = "visible";
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  root = createRoot(document.createElement("div"));
  act(() => root.render(<RefreshWhileVisible />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

const turn = (to: DocumentVisibilityState) => {
  visibility = to;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

test("asks again every 60 s while the page is seen", () => {
  act(() => vi.advanceTimersByTime(59_000));
  expect(refresh).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1_000));
  expect(refresh).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(60_000));
  expect(refresh).toHaveBeenCalledTimes(2);
});

test("asks nothing while hidden, and asks at once when seen again", () => {
  turn("hidden");
  act(() => vi.advanceTimersByTime(5 * 60_000));
  expect(refresh).not.toHaveBeenCalled();
  turn("visible");
  expect(refresh).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(60_000));
  expect(refresh).toHaveBeenCalledTimes(2);
});

test("stops asking when the page is left", () => {
  act(() => root.unmount());
  act(() => vi.advanceTimersByTime(5 * 60_000));
  expect(refresh).not.toHaveBeenCalled();
  root = createRoot(document.createElement("div"));
});
