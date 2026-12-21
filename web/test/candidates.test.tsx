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
    expect(c.querySelector("tbody th")?.textContent).toContain("4.0.2 · 2026-12-18");
  });
});

test("the candidate lists carry every build, set, finding, result and run from labd", async () => {
  const page = await data(load({ viewer: "signed-out", state: "" }));
  const list = (await render(<CandidatesView page={page} />)).container;
  const columns = (row: Element, values: (string | number)[]) =>
    expect([...row.querySelectorAll("td")].map(td => td.textContent)).toEqual(values.map(String));
  for (const s of page.Sets ?? []) {
    const row = list.querySelector(`[id="candidate-${s.Name}"]`)!;
    columns(row, [s.Name, s.Latest, s.Runs, s.Verified, s.Models, s.Words + s.Lab]);
    expect(row.querySelector("a")?.getAttribute("href")).toBe(s.Href);
  }
  for (const b of page.Builds ?? []) {
    const row = list.querySelector(`[data-build="${b.BuildID}"]`)!;
    columns(row, [b.Label + (b.Runtime ? " runtime " + b.Runtime : "") + (b.Built ? " · built " + b.Built : ""),
      (b.Kernel || "–"), b.Boot || "–", (b.Set || "unknown") + (b.SetSource === "packages" ? " (matched by package)" : ""),
      b.Latest, b.Runs, b.Verified, b.Models, b.Tools]);
    expect(row.querySelector("a")?.getAttribute("title")).toBe(b.Words);
  }
  const set = await data(loadSet({ viewer: "signed-out", set: "aurora-7.2-rc3", state: "" }));
  const root = (await render(<CandidateView page={set} />)).container;
  for (const fact of [set.Name, set.Runs, set.VerifiedRuns, set.Words, set.Lab]) expect(root.textContent).toContain(fact);
  const findings = root.querySelectorAll("li[data-state]");
  [...set.Failures ?? [], ...set.Partials ?? []].forEach((f, i) => {
    expect(findings[i].textContent).toBe(`${f.Badge.Label} ${f.Model} (${f.Label}): ${f.FeatureName}, ${f.Summary}`);
    expect(findings[i].querySelector("a")?.getAttribute("href")).toBe("/results" + f.FeatureHref);
  });
  for (const f of set.Matrix.Features ?? []) expect(root.querySelector(`th a[href="/results${f.Href}"]`)?.textContent).toBe(f.Name);
  const rows = root.querySelectorAll("tbody tr:has(td[data-state])");
  set.Matrix.Groups?.forEach(({ Row }, i) => {
    for (const fact of [Row.Name, Row.Meta, Row.Build]) expect(rows[i].querySelector("th")?.textContent).toContain(fact);
    expect([...rows[i].querySelectorAll("td")].map(c => [c.dataset.state, c.title, c.textContent?.[0]]))
      .toEqual(Row.Cells?.map(c => [c.State, c.Title, c.Glyph[0]]));
  });
  for (const s of set.Legend.States ?? []) expect(root.querySelector('[aria-label="Colour code"]')?.textContent).toContain(s.Glyph + " " + s.Words);
  for (const r of [...set.Reports ?? [], ...set.Matched ?? []]) {
    const row = root.querySelector("#report-" + r.PublicID)!;
    for (const fact of [r.Uploaded, r.Model, r.Label, r.Kernel, r.Verified ? "verified" : "community",
      r.Build?.Label, r.Build?.Runtime, r.Build?.MatchedSet, r.Build?.Release, ...r.Build?.Extras ?? [],
      r.Mac?.handle, r.Mac?.words]) if (fact) expect(row.textContent).toContain(fact);
    for (const [key, value] of Object.entries(r.Counts))
      if (key !== "Gap" || value) expect(row.textContent).toContain(value + " " + key.toLowerCase());
    if (r.Mac) expect(row.querySelector(`[data-handle-state="${r.Mac.state}"] svg`)).toBeTruthy();
  }
});

test("a candidate result without tooltip details still links to its run", async () => {
  const set = await data(loadSet({ viewer: "signed-out", set: "aurora-7.2-rc3", state: "" }));
  const cell = set.Matrix.Groups![0].Row.Cells![0];
  cell.Link = "/reports/r7f3a2c";
  const root = (await render(<CandidateView page={set} />)).container;
  expect(root.querySelector("td[data-state] a")?.getAttribute("href")).toBe("/results/reports/r7f3a2c");
});
