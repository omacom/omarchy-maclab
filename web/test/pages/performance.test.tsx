// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as played from "@/app/(lab)/performance/fixtures";
import { readAsk } from "@/lib/performance/ask";
import ConfigurationPage from "@/app/(lab)/performance/[board]/[cores]/page";
import PerformanceLoading from "@/app/(lab)/performance/loading";
import PerformancePage from "@/app/(lab)/performance/page";
import { MatchedTable } from "@/components/performance/matched-table";
import { configKey, figure, value } from "@/lib/performance/shape";
import type { MacPerf, PerfExport } from "@/lib/performance/types";
import macs from "@/test/fixtures/performance/macs.json";
import { axeViolations, byText, click, render } from "./render";
import { NotFound, router } from "./mocks";

vi.mock("next/navigation", async () => (await import("./mocks")).navigation);
vi.mock("next/link", async () => ({ default: (await import("./mocks")).Link }));

function as(viewer: string, state = "") {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", viewer);
  vi.stubEnv("LAB_WEB_FIXTURE_STATE", state);
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const overview = async (params: Record<string, string> = {}) =>
  render(await PerformancePage({ searchParams: Promise.resolve(params) } as never));
const configuration = async (board: string, cores: string, params: Record<string, string> = {}) =>
  render(await ConfigurationPage({ params: Promise.resolve({ board, cores }), searchParams: Promise.resolve(params) } as never));

const releases = ["6.18.1-aurora2", "6.18.2-aurora3", "6.18.3-aurora4", "6.18.4-aurora7"];
const exportOf = (release: string, volunteers = true): PerfExport =>
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "fixtures", "performance", `export-${release}${volunteers ? "" : ".no-volunteers"}.json`), "utf8"));
const macNames = [...new Set((macs.macs as MacPerf[]).map((m) => m.name))];

// The table a panel shows once its Table is pressed: each row's header and
// its cells' figures, a figure not like with like with the one before it
// marked "*".
async function tableOf(root: HTMLElement, title: string) {
  const panel = byText(root, "section", new RegExp(`^${title}`))!;
  await click(panel.querySelector("button[aria-pressed=false]"));
  return [...panel.querySelectorAll("tbody tr")].filter((tr) => !tr.querySelector("th[scope=rowgroup]")).map((tr) => [
    tr.querySelector("th")!.textContent,
    ...[...tr.querySelectorAll("td")].map((td) => td.firstChild!.textContent! + (td.textContent!.includes("*") ? "*" : "")),
  ]);
}

const bare = (cell: string | null) => cell!.replace(/\*$/, "");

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
        expect(bare(row[at + 1])).toBe(figure(c?.headline?.overall ?? null));
      });
    }
  });

  test("draws no trend across Releases that are not like with like, and says so", async () => {
    as("signed-out");
    const root = await overview();
    const panel = byText(root, "section", /^Overall against macOS/)!;
    expect(panel.textContent).toContain("A line breaks where a Release is not like with like");
    // j414c fell back on a row on 6.18.4-aurora7: its line stops before it.
    const table = await tableOf(root, "Overall against macOS");
    const m2max = table.find((r) => r[0]!.includes("M2 Max"))!;
    expect(m2max.slice(1).map((c) => c!.endsWith("*"))).toEqual([false, false, false, true]);
    const m1pro = table.find((r) => r[0]!.includes("M1 Pro"))!;
    expect(m1pro.slice(1).some((c) => c!.endsWith("*"))).toBe(false);
  });

  test("gives no change on a Release that is not like with like with the one before", async () => {
    as("signed-out");
    const root = await overview({ release: "6.18.4-aurora7" });
    const panel = byText(root, "section", /^Overall on 6\.18\.4-aurora7/)!;
    const row = panel.querySelector('a[href^="/performance/j414c/12c-38g"]')!.closest("tr")!;
    expect(row.querySelectorAll("td")[2].textContent).toBe("not like with like");
  });

  test("a Configuration's links keep the reader's Release and Volunteers choice", async () => {
    as("signed-out");
    const root = await overview({ release: "6.18.2-aurora3", volunteers: "false" });
    const want = "/performance/j314s/10c-16g?release=6.18.2-aurora3&volunteers=false";
    expect(byText(root, "section", /^Overall on/)!.querySelector(`a[href="${want}"]`)).not.toBeNull();
    expect(byText(root, "section", /^Matched macOS results/)!.querySelector(`a[href="${want}"]`)).not.toBeNull();
    const gap = byText(root, "section", /^Biggest gaps/)!.querySelector("a")!;
    expect(gap.getAttribute("href")).toMatch(/\?release=6\.18\.2-aurora3&volunteers=false$/);
  });

  test("with Volunteers' Macs hidden, no gap is theirs", async () => {
    as("signed-out");
    const gaps = byText(await overview({ release: "6.18.1-aurora2", volunteers: "false" }), "section", /^Biggest gaps/)!;
    expect(gaps.textContent).not.toContain("MacBook Air (13-inch, M2, 2022)");
  });

  test("says where a gap's two systems use different APIs", async () => {
    as("signed-out");
    const gaps = byText(await overview(), "section", /^Biggest gaps/)!;
    expect(gaps.textContent).toContain("API differs: Vulkan, Metal");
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

describe("without fixtures", () => {
  // Standalone, with neither fixtures nor a configured lab.
  test.each(["", "0", "true"])("LAB_WEB_FIXTURES=%j: both pages are not found, whoever is named", async (on) => {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", undefined);
    vi.stubEnv("LAB_WEB_FIXTURES", on);
    vi.stubEnv("LAB_WEB_FIXTURE_VIEWER", "maintainer");
    await expect(overview()).rejects.toBeInstanceOf(NotFound);
    await expect(configuration("j314s", "10c-16g")).rejects.toBeInstanceOf(NotFound);
  });
});

describe("Performance, for M team and up", () => {
  test.each(["m-team", "maintainer", "admin"])("draws each Mac for %s, every figure in its table", async (viewer) => {
    as(viewer);
    const root = await overview();
    const table = await tableOf(root, "Each Mac against macOS");
    expect(table.map((r) => r[0]!.split(" · ")[0])).toEqual(["m1-pro", "m2-air", "m2-max", "m3-pro"]);
    expect([...root.querySelectorAll("details summary")].map((h) => h.textContent)).toEqual([
      "M13 Configurations · 1 with runs", "M22 Configurations · 2 with runs", "M31 Configuration · 1 with runs",
    ]);
    expect([...root.querySelectorAll("th[scope=rowgroup]")].map((h) => h.textContent)).toEqual(["M1", "M2", "M3"]);
    for (const row of table) {
      const name = row[0]!.split(" · ")[0];
      releases.forEach((release, at) => {
        const m = (macs.macs as MacPerf[]).find((x) => x.name === name && x.release === release);
        expect(bare(row[at + 1])).toBe(figure(m?.overall ?? null));
      });
    }
    expect(await axeViolations(root)).toEqual([]);
  });

  test("shows an older Mac's Overall only against its own macOS version", async () => {
    as("m-team");
    const older = { ...macs.macs[0], older_build: "27B74", macos_version: "27.1" };
    vi.spyOn(played, "macsOf").mockResolvedValue({ kind: "ok", data: [older, macs.macs[1]] });
    const root = await overview();
    const waiting = root.querySelector('[aria-label="Waiting for a macOS run"]');
    expect(waiting?.textContent).toContain("macOS 27.1");
    expect(waiting?.textContent).toContain("m1-pro");
    expect(waiting?.textContent).toContain("6.18.4-aurora7");
    expect(waiting?.textContent).toContain("86.3%");
    const table = await tableOf(root, "Each Mac against macOS");
    expect(table.map((row) => row[0])).toEqual([expect.stringContaining("m2-max")]);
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
      expect(bare(table[0][at + 1])).toBe(figure(was?.headline?.overall ?? null));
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

  test("names each benchmark as labd does, with its APIs where they differ, and Storage by SSD", async () => {
    as("signed-out");
    const root = await configuration("j414c", "12c-38g");
    const matched = byText(root, "section", /^Matched macOS results on/)!;
    const row = byText(matched, "tbody th", /llama-prompt-gpu/)!;
    expect(row.textContent).toContain("API differs: Vulkan, Metal");
    expect(byText(matched, "tbody th", /coremark-single/)!.textContent).not.toContain("API differs");
    const storage = [...matched.querySelectorAll("tbody th")].filter((th) => th.textContent!.includes("SSD 2 TB"));
    expect(storage.length).toBeGreaterThan(0);
    const options = [...root.querySelectorAll<HTMLOptionElement>("select[name=metric] option")].map((o) => o.value);
    expect(options.filter((v) => v.endsWith("@2000")).length).toBe(storage.length);
  });

  test("joins labd's lines to their rows by key, two SSD capacities apart", async () => {
    const head = structuredClone(exportOf("6.18.3-aurora4").configurations!.find((c) => configKey(c) === "j414c/12c-38g")!.headline!);
    const seq = head.metrics!.find((m) => m.category === "Storage")!;
    const small = { ...seq, capacity: 512, omarchy: 1234.5 };
    head.metrics = [...head.metrics!.filter((m) => m !== seq), small, seq];
    const lines = [
      { Key: `${seq.metric}@2000`, Group: "SSD 2 TB", Name: "Read, 2 TB", Unit: seq.unit, API: "" },
      { Key: `${seq.metric}@512`, Group: "SSD 512 GB", Name: "Read, 512 GB", Unit: seq.unit, API: "" },
    ];
    const root = await render(<MatchedTable headline={head} release="6.18.3-aurora4" sections={[{ ID: "storage", Name: "Storage", Lines: lines }]} />);
    const row = (name: string) => byText(root, "tbody th", new RegExp(name))!.closest("tr")!.querySelector("td")!.textContent;
    expect(row("Read, 512 GB")).toBe("1,234.5");
    expect(row("Read, 2 TB")).toBe(value(seq.omarchy));
  });

  test("the benchmark across Releases says where its APIs differ", async () => {
    as("signed-out");
    const root = await configuration("j414c", "12c-38g", { metric: "llama-prompt-gpu" });
    expect(byText(root, "section", /^A benchmark across Releases/)!.textContent).toContain("API differs: Vulkan, Metal");
  });

  test("its performance.json link keeps Volunteers hidden", async () => {
    as("signed-out");
    const root = await configuration("j314s", "10c-16g", { volunteers: "false" });
    expect(byText(root, "a", "performance.json")!.getAttribute("href")).toContain("volunteers=false");
  });

  test("a benchmark's change is from its Base, and none where it is not like with like", async () => {
    as("signed-out");
    const root = await configuration("j414c", "12c-38g", { metric: "llama-gen-cpu" });
    const panel = byText(root, "section", /^A benchmark across Releases/)!;
    const cells = [...panel.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
    expect(cells[0][3]).toBe("Base");
    // It fell back on 6.18.4-aurora7: no score, no change.
    expect(cells[3][1]).toBe("–");
    expect(cells[3][3]).toBe("—");
  });

  test("error: asks labd again by itself", async () => {
    as("signed-out", "error");
    vi.useFakeTimers();
    try {
      await overview();
      await configuration("j314s", "10c-16g");
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(router.refresh).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a Configuration only Volunteers measured is not found with their Macs hidden", async () => {
    as("signed-out");
    expect((await configuration("j413", "8c-10g")).querySelector("h1")!.textContent).toContain("M2");
    await expect(configuration("j413", "8c-10g", { volunteers: "false" })).rejects.toBeInstanceOf(NotFound);
  });

  test("one that waits for its macOS result opens, and says so", async () => {
    as("signed-out");
    const root = await configuration("j293", "8c-8g");
    expect(root.querySelector("h1")!.textContent).toBe("MacBook Pro (13-inch, M1, 2020)");
    expect(root.textContent).toContain("Its Macs wait for their macOS result.");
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

test("the Configuration keeps added packages and their measurements apart", async () => {
  as("signed-out");
  const page = (await played.configOf("j314s", "10c-16g", readAsk({})))!;
  page.Added = [{Name:"MLX", Unit:"ops/s", Release:"7.3", Adds:"omarchy-mlx", Omarchy:"42", MacOS:"50", Ratio:"84%", Macs:2, APIDiffers:"API differs"}];
  vi.spyOn(played, "configOf").mockResolvedValueOnce(page);
  const root = await configuration("j314s", "10c-16g");
  const section = byText(root, "section", /^With packages the lab added/);
  for (const word of ["MLX", "ops/s", "7.3", "omarchy-mlx", "42", "50", "84%", "2 Macs", "API differs"]) {
    expect(section?.textContent).toContain(word);
  }
});

test("heat colours describe scores and labd judges tolerance even at the same score", async () => {
  as("signed-out");
  const page = (await played.pageOf(readAsk({}), false))!;
  const row = page.Families!.flatMap(f => f.Rows ?? []).find(r => r.Href.includes("j314s/10c-16g"))!;
  row.Overall.Colour = "grey";
  vi.spyOn(played, "pageOf").mockResolvedValueOnce(page);
  const root = await overview();
  const cell = root.querySelector('details a[href*="j314s/10c-16g"]')!.closest("tr")!.querySelectorAll("td")[3];
  expect(cell.getAttribute("title")).toContain("Within");
  expect(root.querySelector('[aria-label="Heatmap scores"] .bg-heat-4')?.textContent).toContain("90–94");
  expect(root.querySelector('a[href*="performance.json"]')?.classList.contains("underline")).toBe(true);
});

test("an unavailable team answer leaves the public figures and says why", async () => {
  as("m-team");
  vi.spyOn(played, "macsOf").mockResolvedValueOnce({kind:"error",sentence:"labd is not answering."});
  const root = await overview();
  expect(root.querySelector("[role=alert]")?.textContent).toContain("labd is not answering");
  expect(root.textContent).toContain("Matched macOS results");
});

test("each trend line has its own colour, dash and name at the last Release", async () => {
  const { TrendChart } = await import("@/components/performance/trend-chart");
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 256));
  const patterns = ["", "6 3", "2 3", "8 3 2 3", "1 2", "10 4"];
  const series = patterns.map((_, i) => ({
    key: String(i), name: "Configuration " + i, label: "Line " + i, values: [20, 30 + i * 10], joined: [false, true],
  }));
  const root = await render(<TrendChart id="trend" title="Trend" description="" of="Configuration"
    trend={{ releases: ["first", "last"], series }} />);
  const lines = root.querySelectorAll("path.recharts-line-curve");
  expect(lines).toHaveLength(series.length);
  lines.forEach((line, i) => {
    const colour = `var(--chart-${i + 1})`;
    expect(line.getAttribute("stroke")).toBe(colour);
    expect(line.getAttribute("stroke-dasharray") ?? "").toBe(patterns[i]);
    const label = root.querySelector(`svg text[fill="${colour}"]`);
    expect(label?.textContent).toBe(series[i].label);
    const end = line.getAttribute("d")!.split("L").at(-1)!.split(",").map(Number);
    expect(Number(label?.getAttribute("x"))).toBeCloseTo(end[0] + 8);
    expect(Number(label?.getAttribute("y"))).toBeCloseTo(end[1]);
  });
});
