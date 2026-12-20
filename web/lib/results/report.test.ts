import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { counts, expectedGap, listed, omarchyVersion, reportView, stateOfOutcome, uploaded } from "./report";
import type { ReportDocument, ReportShown, ReportsExport } from "./types";

const fixtures = join(import.meta.dirname, "..", "..", "test", "fixtures");
const read = <T,>(path: string) => JSON.parse(readFileSync(join(fixtures, path), "utf8")) as T;

test("a check counts as a gap where the catalogue expects it to fail on this Mac", () => {
  const doc = {
    checks: [
      { id: "a", status: "pass" },
      { id: "b", status: "fail", classification: { outcome: "regression" } },
      { id: "c", status: "fail", classification: { outcome: "not-in-aurora" } },
      { id: "d", status: "fail", classification: { outcome: "not-applicable" } },
      { id: "e", status: "skip" },
    ],
  } as unknown as ReportDocument;
  expect(counts(doc)).toEqual({ Pass: 1, Fail: 1, Gap: 2, Skip: 1 });
  const [pass, , gap] = doc.checks ?? [];
  expect(expectedGap(pass)).toBe(false);
  expect(expectedGap(gap)).toBe(true);
});

test("an outcome the web does not know is unknown, never a pass", () => {
  expect(stateOfOutcome("works")).toBe("works");
  expect(stateOfOutcome("something-new")).toBe("unknown");
});

test("a run's release is its Omarchy package's version, or a reference run's distro", () => {
  const doc = (stack: string, packages: { name: string; version: string }[]) => ({ system: { stack, distro: "fedora-asahi-remix", packages } }) as unknown as ReportDocument;
  expect(omarchyVersion(doc("converged", [{ name: "omarchy", version: "4.0.2-1" }]))).toBe("4.0.2-1");
  expect(omarchyVersion(doc("reference", []))).toBe("fedora-asahi-remix");
  expect(omarchyVersion(doc("converged", []))).toBe("unknown");
});

test("an upload time is written as the lab's pages write it", () => {
  expect(uploaded("2026-12-18T09:12:41Z")).toBe("2026-12-18 09:12 UTC");
});

test("a report's page has its machine, its checks by section and its inventory", () => {
  const view = reportView(read<ReportShown>("report/Hd5sP8gQ2uJx.json"));
  expect(view.hidden).toBe(true);
  expect(view.unattended).toBe(true);
  expect(view.model).toBe("Apple MacBook Pro (16-inch, M2 Max, 2023)");
  expect(view.machine.map((m) => m.label)).toContain("kernel");
  expect(view.sections.length).toBeGreaterThan(0);
  expect(view.sections.flatMap((s) => s.checks)).toHaveLength(read<ReportShown>("report/Hd5sP8gQ2uJx.json").report.checks?.length ?? -1);
  expect(view.mac).toEqual({ handle: "grace", state: "not-on-team", words: "not on M team" });
});

test("the published reports list is newest first", () => {
  const runs = listed(read<ReportsExport>("reports/export.json"));
  const times = runs.map((r) => r.uploaded);
  expect(times).toEqual([...times].sort().reverse());
  expect(runs.every((r) => r.counts.Pass + r.counts.Fail + r.counts.Gap + r.counts.Skip > 0)).toBe(true);
});
