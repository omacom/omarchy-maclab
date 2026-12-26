// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { load as loadSet } from "@/app/(lab)/candidates/[set]/data";
import { load } from "@/app/(lab)/candidates/data";
import { CandidatesView, CandidateView } from "@/components/candidates/candidates-view";
import { forPage, viewers } from "@/lib/fixture-labd";
import { render } from "./dom";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));

vi.stubEnv("LAB_WEB_FIXTURES", "1");

afterEach(() => {
  document.body.innerHTML = "";
});

async function data<T>(called: Promise<{ ok: true; data: T } | { ok: false; sentence: string }>) {
  const c = await called;
  if (!c.ok) throw new Error(c.sentence);
  return c.data;
}

describe("Candidate sets, for anyone", () => {
  test("every viewer, signed out too, sees the sets and a set", async () => {
    for (const viewer of viewers) {
      expect(forPage(await load({ viewer, state: "" }), viewer, "/candidates")).toHaveProperty("data");
      expect(forPage(await loadSet({ viewer, set: "aurora-7.2-rc3", state: "" }), viewer, "/c")).toHaveProperty("data");
    }
  });

  test("a set labd does not know is not found; labd not answering is said", async () => {
    await expect(async () => forPage(await loadSet({ viewer: "signed-out", set: "x", state: "" }), "signed-out", "/c")).rejects.toThrow("not found");
    expect(forPage(await load({ viewer: "signed-out", state: "unreachable" }), "signed-out", "/candidates")).toEqual({
      sentence: "labd is not answering: try again in a moment.",
    });
  });

  test("each set with its result and the lab's verdict beside it, and every build a run was on", async () => {
    const c = (await render(<CandidatesView page={await data(load({ viewer: "signed-out", state: "" }))} />)).container;
    const rc3 = c.querySelector("#candidate-aurora-7\\.2-rc3");
    expect(rc3?.getAttribute("data-verdict")).toBe("blocked");
    expect(rc3?.textContent).toContain("Failing: 1 failure, 1 regression");
    expect(rc3?.textContent).toContain("Qualified by the lab, 2026-12-18");
    expect(c.querySelectorAll("tr[data-build]")).toHaveLength(3);
    expect(c.textContent).toContain("(matched by package)");
    expect(c.querySelector('tr[data-build="omarchy-dev-x"]')?.textContent).toContain("unknown");
  });

  test("every set the list links opens", async () => {
    const page = await data(load({ viewer: "signed-out", state: "" }));
    for (const s of page.Sets ?? []) {
      expect(s.Href).toBe(`/candidates/${s.Name}`);
      expect(forPage(await loadSet({ viewer: "signed-out", set: s.Name, state: "" }), "signed-out", s.Href)).toHaveProperty("data");
    }
  });

  test("with no run yet it says so", async () => {
    const c = (await render(<CandidatesView page={await data(load({ viewer: "admin", state: "empty" }))} />)).container;
    expect(c.textContent).toContain("No runs on candidate images yet.");
    expect(c.textContent).toContain("No runs on an Omarchy build yet.");
  });

  test("one set: its result and findings, the matrix with every value printed and its legend, and its runs", async () => {
    const c = (await render(<CandidateView page={await data(loadSet({ viewer: "signed-out", set: "aurora-7.2-rc3", state: "" }))} />)).container;
    expect(c.querySelector("#verdict")?.textContent).toBe("Failing: 1 failure, 1 regression");
    expect(c.querySelectorAll("li[data-state]")).toHaveLength(3);
    const cells = [...c.querySelectorAll("td[data-state]")];
    expect(cells).toHaveLength(6);
    for (const cell of cells) expect(cell.querySelector(".sr-only")?.textContent).toBe(cell.getAttribute("title"));
    expect(c.querySelector("ul[aria-label=\"Colour code\"]")?.textContent).toMatch(/works.*partial.*regression/);
    expect(c.querySelector("#report-r7f3a2c")?.textContent).toContain("verified");
    expect(c.querySelector("#report-r6e1b9d")?.textContent).toContain("community");
    expect(c.querySelector("#report-r7f3a2c")?.textContent).toContain("image 2026.12.1");
    expect(c.querySelector("#report-r5d0c8e a[href='/candidates/aurora-7.2-rc3']")?.textContent).toBe("aurora-7.2-rc3");
    expect(c.textContent).toContain("Runs matched by package");
    expect(c.querySelector("tbody th[scope=row]")?.textContent).toContain("4.0.2 · 2026-12-18");
  });
});

test("a candidate result without tooltip details still links to its run", async () => {
  const set = await data(loadSet({ viewer: "signed-out", set: "aurora-7.2-rc3", state: "" }));
  const cell = set.Matrix.Groups![0].Row.Cells![0];
  cell.Link = "/reports/r7f3a2c";
  const root = (await render(<CandidateView page={set} />)).container;
  expect(root.querySelector("td[data-state] a")?.getAttribute("href")).toBe("/results/reports/r7f3a2c");
});
