// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ConfigurationPage from "@/app/(lab)/performance/[board]/[cores]/page";
import PerformanceLoading from "@/app/(lab)/performance/loading";
import PerformancePage from "@/app/(lab)/performance/page";
import { configKey, figure } from "@/lib/performance/shape";
import type { MacPerf, PerfExport } from "@/lib/performance/types";
import { answers } from "@/test/fixtures/performance";
import macs from "@/test/fixtures/performance/macs.json";
import { axeViolations, byText, click, render } from "../render";
import { NotFound, router } from "./mocks";

vi.mock("next/navigation", async () => (await import("./mocks")).navigation);
vi.mock("next/link", async () => ({ default: (await import("./mocks")).Link }));

function as(viewer: string, state = "") {
  vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", viewer);
  vi.stubEnv("LAB_WEB_FIXTURE_STATE", state);
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

const overview = async (params: Record<string, string> = {}) =>
  render(await PerformancePage({ searchParams: Promise.resolve(params) } as never));
const configuration = async (board: string, cores: string, params: Record<string, string> = {}) =>
  render(await ConfigurationPage({ params: Promise.resolve({ board, cores }), searchParams: Promise.resolve(params) } as never));

const releases = ["6.18.1-aurora2", "6.18.2-aurora3", "6.18.3-aurora4", "6.18.4-aurora7"];
const exportOf = (release: string, volunteers = true) => answers[`export-${release}${volunteers ? "" : ".no-volunteers"}`] as PerfExport;
const macNames = [...new Set((macs.macs as MacPerf[]).map((m) => m.name))];

// The table a panel shows once its Table is pressed: each row's header and
// its cells' text.
async function tableOf(root: HTMLElement, title: string) {
  const panel = byText(root, "section", new RegExp(`^${title}`))!;
  await click(panel.querySelector("button[aria-pressed=false]"));
  return [...panel.querySelectorAll("tbody tr")].map((tr) => [tr.querySelector("th")!.textContent, ...[...tr.querySelectorAll("td")].map((td) => td.textContent)]);
}

describe("Performance, for anyone", () => {
  test("shows Configurations and names no Mac to the public", async () => {
    as("signed-out");
    const root = await overview();
    expect(root.textContent).toContain("MacBook Pro (14-inch, M1 Pro, 2021)");
    expect(byText(root, "h2", "Each Mac against macOS")).toBeUndefined();
    for (const name of macNames) expect(root.innerHTML).not.toContain(name);
    expect(await axeViolations(root)).toEqual([]);
  });

  test.each(["no-role", "volunteer"])("names no Mac to %s either", async (viewer) => {
    as(viewer);
    const root = await overview();
    for (const name of macNames) expect(root.innerHTML).not.toContain(name);
  });

  test("the trend's table has every figure it draws, as labd gave it", async () => {
    as("signed-out");
    const table = await tableOf(await overview(), "Overall against macOS");
    const latest = exportOf("6.18.4-aurora7");
    expect(table).toHaveLength(latest.configurations!.length);
    for (const row of table) {
      const name = row[0];
      releases.forEach((release, at) => {
        const c = exportOf(release).configurations!.find((x) => x.name === name);
        expect(row[at + 1]).toBe(figure(c?.headline?.overall ?? null));
      });
    }
  });

  test("the change on the Release shown is labd's Overall and its points from the Release before", async () => {
    as("signed-out");
    const root = await overview();
    const panel = byText(root, "section", /^Overall on 6\.18\.3-aurora4/)!;
    expect(panel.textContent).toContain("from 6.18.2-aurora3");
    for (const c of exportOf("6.18.3-aurora4").configurations!) {
      const was = exportOf("6.18.2-aurora3").configurations!.find((x) => configKey(x) === configKey(c))!;
      const row = panel.querySelector(`a[href="/performance/${configKey(c)}"]`)!.closest("tr")!;
      const cells = [...row.querySelectorAll("td")].map((td) => td.textContent);
      expect(cells[1]).toBe(figure(c.headline!.overall));
      const points = Math.round((c.headline!.overall! - was.headline!.overall!) * 10) / 10;
      expect(cells[2]).toContain(`${points > 0 ? "+" : points < 0 ? "−" : "±"}${Math.abs(points).toFixed(1)} pts`);
    }
  });

  test("the matched macOS results print labd's figures, category by category", async () => {
    as("signed-out");
    const root = await overview();
    const c = exportOf("6.18.3-aurora4").configurations![0];
    const row = byText(root, "#families-title + p ~ details tbody th, details tbody th", new RegExp(c.name.replace(/[()]/g, "\\$&")))!.closest("tr")!;
    const cells = [...row.querySelectorAll("td")].map((td) => td.textContent);
    expect(cells).toContain(figure(c.headline!.overall));
    for (const cat of c.headline!.categories!) expect(cells).toContain(figure(cat.figure));
    expect(cells).toContain(`${c.headline!.coverage.measured} of ${c.headline!.coverage.rows}`);
  });

  test("keeps the Release and set pickers and Show Volunteer Macs in the address", async () => {
    as("signed-out");
    const root = await overview({ release: "6.18.2-aurora3", volunteers: "false" });
    expect(root.querySelector<HTMLSelectElement>("select[name=release]")!.value).toBe("6.18.2-aurora3");
    const box = root.querySelector<HTMLInputElement>("input[type=checkbox][name=volunteers]")!;
    expect(box.checked).toBe(false);
    await click(box);
    expect(router.push).toHaveBeenLastCalledWith("/performance?release=6.18.2-aurora3");
    const set = root.querySelector<HTMLSelectElement>("select[name=set]")!;
    set.value = "bench-3";
    set.form!.requestSubmit();
    // The box was just ticked, so Volunteers show.
    expect(router.push).toHaveBeenLastCalledWith("/performance?set=bench-3");
  });

  test("with Volunteers' Macs hidden, leaves out a Configuration only they measured", async () => {
    as("signed-out");
    const shown = await overview();
    expect(shown.querySelector('a[href="/performance/j413/8c-10g"]')).not.toBeNull();
    const hidden = await overview({ volunteers: "false" });
    expect(hidden.querySelector('a[href="/performance/j413/8c-10g"]')).toBeNull();
  });

  test("empty: says no Release is measured yet, and still lists the models", async () => {
    as("signed-out", "empty");
    const root = await overview();
    expect(root.textContent).toContain("No Release has been measured yet");
    expect(root.textContent).toContain("Lend a Mac of this model");
  });

  test("a set no Release was measured with is as empty", async () => {
    as("signed-out");
    expect((await overview({ set: "bench-2" })).textContent).toContain("No Release has been measured yet");
  });

  test("a set labd does not know is not found", async () => {
    as("signed-out");
    await expect(overview({ set: "bench-99" })).rejects.toBeInstanceOf(NotFound);
  });

  test("error: says labd did not answer", async () => {
    as("signed-out", "error");
    expect(byText(await overview(), "[role=alert] p", "The lab could not answer")).toBeDefined();
  });

  test("loading: says what it waits for", async () => {
    expect((await render(<PerformanceLoading />)).querySelector("[role=status]")!.textContent).toContain("Asking the lab");
  });
});

describe("Performance, for M team and up", () => {
  test.each(["m-team", "maintainer", "admin"])("draws each Mac for %s, every figure in its table", async (viewer) => {
    as(viewer);
    const root = await overview();
    const table = await tableOf(root, "Each Mac against macOS");
    expect(table.map((r) => r[0]!.split(" · ")[0])).toEqual(["m1-pro", "m2-air", "m2-max", "m3-pro"]);
    for (const row of table) {
      const name = row[0]!.split(" · ")[0];
      releases.forEach((release, at) => {
        const m = (macs.macs as MacPerf[]).find((x) => x.name === name && x.release === release);
        expect(row[at + 1]).toBe(figure(m?.overall ?? null));
      });
    }
    expect(await axeViolations(root)).toEqual([]);
  });

  test("hides Volunteers' Macs when asked", async () => {
    as("maintainer");
    const table = await tableOf(await overview({ volunteers: "false" }), "Each Mac against macOS");
    expect(table.map((r) => r[0]!.split(" · ")[0])).toEqual(["m1-pro", "m2-max", "m3-pro"]);
  });
});

describe("a Configuration's page", () => {
  test("shows its facts, tiles, trend, a benchmark across Releases and its matched results", async () => {
    as("signed-out");
    const root = await configuration("j414c", "12c-38g");
    const c = exportOf("6.18.3-aurora4").configurations!.find((x) => configKey(x) === "j414c/12c-38g")!;
    expect(root.querySelector("h1")!.textContent).toBe(c.name);
    const tiles = root.querySelector("ul[aria-label=Categories]")!.textContent!;
    for (const cat of c.headline!.categories!) expect(tiles).toContain(`${cat.name}${figure(cat.figure)}`);
    const table = await tableOf(root, "Overall against macOS");
    expect(table.map((r) => r[0])).toEqual(["Overall", ...c.headline!.categories!.map((x) => x.name)]);
    releases.forEach((release, at) => {
      const was = exportOf(release).configurations!.find((x) => configKey(x) === "j414c/12c-38g");
      expect(table[0][at + 1]).toBe(figure(was?.headline?.overall ?? null));
    });
    for (const name of macNames) expect(root.innerHTML).not.toContain(name);
    expect(await axeViolations(root)).toEqual([]);
  });

  test("keeps the benchmark in the address, with its Base and changes", async () => {
    as("signed-out");
    const root = await configuration("j314s", "10c-16g", { metric: "7zip" });
    const select = root.querySelector<HTMLSelectElement>("select[name=metric]")!;
    expect(select.value).toBe("7zip");
    const panel = byText(root, "section", /^A benchmark across Releases/)!;
    const cells = [...panel.querySelectorAll("tbody tr")].map((tr) => tr.querySelectorAll("td")[3].textContent);
    expect(cells[0]).toBe("Base");
    select.value = "coremark-all";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(router.push).toHaveBeenCalledWith("/performance/j314s/10c-16g?metric=coremark-all", { scroll: false });
  });

  test("a Configuration only Volunteers measured is not found with their Macs hidden", async () => {
    as("signed-out");
    expect((await configuration("j413", "8c-10g")).querySelector("h1")!.textContent).toContain("M2");
    await expect(configuration("j413", "8c-10g", { volunteers: "false" })).rejects.toBeInstanceOf(NotFound);
  });

  test("one labd does not have is not found", async () => {
    as("signed-out");
    await expect(configuration("j999", "1c-1g")).rejects.toBeInstanceOf(NotFound);
  });

  test("not measured on the Release shown: says so", async () => {
    as("signed-out");
    expect((await configuration("j514s", "12c-18g", { release: "6.18.1-aurora2" })).textContent).toContain("Not measured on this Release");
  });

  test("error: says labd did not answer", async () => {
    as("signed-out", "error");
    expect(byText(await configuration("j314s", "10c-16g"), "[role=alert] p", "The lab could not answer")).toBeDefined();
  });
});
