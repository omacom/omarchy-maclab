// @vitest-environment jsdom
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { load } from "@/app/(lab)/results/data";
import { AskTwice, type Step } from "@/components/results/ask-twice";
import { Heatmap } from "@/components/results/heatmap";
import { byChip, chipIn } from "@/lib/chips";
import type { Acted } from "@/lib/results/played";
import type { MatrixPage } from "@/lib/results/types";
import { router } from "./render";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let nav: ReturnType<typeof router>;

beforeEach(() => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  nav = router();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllEnvs();
});

const mount = (tree: ReactNode) => act(() => root.render(<AppRouterContext.Provider value={nav}>{tree}</AppRouterContext.Provider>));
const key = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
const at = () => (document.activeElement as HTMLElement | null)?.dataset.cell;
const click = (el: Element | null | undefined) =>
  act(async () => {
    (el as HTMLElement).click();
  });
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);

// The matrix with its Macs in the order they are shown, by chip.
async function matrixPage() {
  const page = (await load({})) as MatrixPage;
  page.Matrix.Groups = byChip(page.Matrix.Groups!, (g) => chipIn(g.Row.Name)).flatMap(([, groups]) => groups);
  return page;
}

test("the matrix moves by arrow keys, Home and End, keeps one cell in the tab order, and shows the cell it is on", async () => {
  const page = await matrixPage();
  const rows = page.Matrix.Groups!.length;
  const last = page.Matrix.Features!.length - 1;
  await mount(<Heatmap matrix={page.Matrix} look="heatmap" />);
  const details = () => host.querySelector("[data-details]")?.textContent ?? "";
  expect(details()).toContain("Point at a cell");

  act(() => host.querySelector<HTMLElement>('[data-cell="0:0"]')!.focus());
  expect(at()).toBe("0:0");
  key("ArrowRight");
  key("ArrowRight");
  expect(at()).toBe("0:2");
  key("ArrowDown");
  expect(at()).toBe("1:2");
  expect(host.querySelectorAll('[data-cell][tabindex="0"]')).toHaveLength(1);
  expect(host.querySelector('[data-cell][tabindex="0"]')?.getAttribute("data-cell")).toBe("1:2");
  expect(details()).toContain(page.Matrix.Groups![1].Row.Cells![2].Tip.Heading);
  key("End");
  expect(at()).toBe(`1:${last}`);
  key("Home");
  expect(at()).toBe("1:0");
  key("ArrowLeft");
  expect(at()).toBe("1:0");
  key("End", { ctrlKey: true });
  expect(at()).toBe(`${rows - 1}:${last}`);
  key("ArrowDown");
  expect(at()).toBe(`${rows - 1}:${last}`);
  key("Home", { ctrlKey: true });
  expect(at()).toBe("0:0");
});

test("a group's builds open into rows the keyboard reaches too", async () => {
  const page = await matrixPage();
  await mount(<Heatmap matrix={page.Matrix} look="heatmap" />);
  const toggle = button("Show builds (2)")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(toggle.textContent).toBe("Hide builds (2)");
  const row = toggle.closest("tr")!;
  act(() => row.querySelector<HTMLElement>("[data-cell]")!.focus());
  const [r, c] = at()!.split(":").map(Number);
  key("ArrowDown");
  expect(at()).toBe(`${r + 1}:${c}`);
  const rows = [...host.querySelectorAll("tr")];
  const below = rows[rows.indexOf(row) + 1];
  expect(document.activeElement?.closest("tr")).toBe(below);
  expect(below.getAttribute("data-build")).toBe("true");
});

test("an action asks first, goes ahead only on the second press, and says what was done", async () => {
  const act1 = vi.fn(async (confirm: boolean): Promise<Acted> => (confirm ? { done: true } : { asked: "Delete this report and its evidence for good" }));
  const steps: Step[] = [{ label: "Delete", go: "Delete for good", risky: true, act: act1 }];
  await mount(<AskTwice steps={steps} name="report q4Xh2LmA9pRt" />);

  await click(button("Delete report q4Xh2LmA9pRt"));
  expect(act1).toHaveBeenCalledWith(false);
  const group = host.querySelector('[role="group"]');
  expect(group?.getAttribute("aria-label")).toBe("Confirm: Delete report q4Xh2LmA9pRt");
  expect(group?.textContent).toContain("Delete this report and its evidence for good?");
  expect(document.activeElement?.textContent).toBe("Delete for good");

  // Escape keeps it, and gives the keyboard back to the button it came from.
  key("Escape");
  expect(host.querySelector('[role="group"]')).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Delete report q4Xh2LmA9pRt");
  expect(act1).toHaveBeenCalledTimes(1);

  await click(button("Delete report q4Xh2LmA9pRt"));
  await click(button("Delete for good"));
  expect(act1).toHaveBeenLastCalledWith(true);
  expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe("Delete for good: done.");
  expect(nav.refresh).toHaveBeenCalled();
});

test("an action the web asks itself acts only on the second press, and says what labd refused", async () => {
  const hide = vi.fn(async (): Promise<Acted> => ({ refused: "The lab's web does not reach labd yet." }));
  await mount(<AskTwice steps={[{ label: "Hide", go: "Hide it", sentence: "Hide this report from every public page and export", act: hide }]} name="report x" />);
  await click(button("Hide report x"));
  expect(hide).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Hide this report from every public page and export?");
  await click(button("Keep it"));
  expect(hide).not.toHaveBeenCalled();
  await click(button("Hide report x"));
  await click(button("Hide it"));
  expect(hide).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[aria-live="polite"]')?.textContent).toBe("The lab's web does not reach labd yet.");
  expect(nav.refresh).not.toHaveBeenCalled();
});

test("pointing at a cell shows its details without moving the keyboard's place, which comes back when the pointer leaves", async () => {
  const page = await matrixPage();
  await mount(<Heatmap matrix={page.Matrix} look="heatmap" />);
  const details = () => host.querySelector("[data-details]")?.textContent ?? "";
  const cells = page.Matrix.Groups!.map((g) => g.Row.Cells!);
  act(() => host.querySelector<HTMLElement>('[data-cell="0:0"]')!.focus());
  expect(details()).toContain(cells[0][0].Title);
  const other = host.querySelector<HTMLElement>('[data-cell="1:3"]')!;
  act(() => {
    other.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body }));
  });
  expect(details()).toContain(cells[1][3].Tip.Meaning);
  expect(host.querySelector('[data-cell][tabindex="0"]')?.getAttribute("data-cell")).toBe("0:0");
  act(() => {
    other.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
  });
  expect(details()).toContain(cells[0][0].Title);
});

test("the details follow the matrix as it is refetched, and go with a cell that went", async () => {
  const page = await matrixPage();
  await mount(<Heatmap matrix={page.Matrix} look="heatmap" />);
  const details = () => host.querySelector("[data-details]")?.textContent ?? "";
  act(() => host.querySelector<HTMLElement>('[data-cell="1:2"]')!.focus());
  const fresh = structuredClone(page.Matrix);
  fresh.Groups![1].Row.Cells![2].Title = "3 doesn't work · verified";
  await mount(<Heatmap matrix={fresh} look="heatmap" />);
  expect(details()).toContain("3 doesn't work · verified");
  const fewer = { ...fresh, Groups: fresh.Groups!.slice(0, 1) };
  await mount(<Heatmap matrix={fewer} look="heatmap" />);
  expect(details()).toContain("Point at a cell");
});

test("Publish disappears while the question is open, but refresh waits for labd", async () => {
  const actions = await import("@/app/(lab)/results/actions");
  const { Publish } = await import("@/components/results/publish");
  let finish!: (answer: Acted) => void;
  const pending = new Promise<Acted>((resolve) => { finish = resolve; });
  using publish = vi.spyOn(actions, "publishCompare").mockReturnValueOnce(pending);
  await mount(<Publish id="c-private" />);
  await click(button("Publish Compare c-private"));
  expect(host.querySelector('[data-step="Publish"]')).toBeNull();
  expect(publish).not.toHaveBeenCalled();
  await click(button("Publish it"));
  expect(publish).toHaveBeenCalledWith("c-private");
  expect(nav.refresh).not.toHaveBeenCalled();
  await act(async () => finish({ done: true }));
  expect(nav.refresh).toHaveBeenCalledOnce();
});

test("the matrix heads its Macs with their chip, M1 first", async () => {
  const page = (await load({})) as MatrixPage;
  await mount(<Heatmap matrix={page.Matrix} look="table" />);
  expect([...host.querySelectorAll("th[scope=rowgroup]")].map((h) => h.textContent)).toEqual(["M1", "M2"]);
});
