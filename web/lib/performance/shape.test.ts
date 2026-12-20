import { describe, expect, test } from "vitest";
import e1 from "@/test/fixtures/performance/export-6.18.1-aurora2.json";
import e2 from "@/test/fixtures/performance/export-6.18.2-aurora3.json";
import e3 from "@/test/fixtures/performance/export-6.18.3-aurora4.json";
import e3hidden from "@/test/fixtures/performance/export-6.18.3-aurora4.no-volunteers.json";
import e4 from "@/test/fixtures/performance/export-6.18.4-aurora7.json";
import macs from "@/test/fixtures/performance/macs.json";
import {
  categoryOf,
  changeOn,
  configKey,
  drawn,
  figure,
  heatBand,
  macTrend,
  maxSeries,
  metricAcross,
  overallOf,
  rowsOf,
  shortName,
  signed,
  trendOf,
  value,
} from "./shape";
import type { MacPerf, PerfExport } from "./types";

// labd lists Releases newest first.
const exports = [e4, e3, e2, e1] as PerfExport[];

function config(e: PerfExport, key: string) {
  return e.configurations!.find((c) => configKey(c) === key)!;
}

describe("a trend", () => {
  const t = trendOf(exports, overallOf);

  test("runs oldest Release first", () => {
    expect(t.releases).toEqual(["6.18.1-aurora2", "6.18.2-aurora3", "6.18.3-aurora4", "6.18.4-aurora7"]);
  });

  test("has a series per Configuration, keyed as its address", () => {
    expect(t.series.map((s) => s.key)).toEqual(["j314s/10c-16g", "j414c/12c-38g", "j413/8c-10g", "j514s/12c-18g"]);
    expect(t.series[0].label).toBe("M1 Pro 10/16");
  });

  test("draws exactly labd's Overall on each Release", () => {
    for (const s of t.series) {
      t.releases.forEach((release, at) => {
        const e = exports.find((x) => x.release!.kernel === release)!;
        const c = e.configurations!.find((x) => configKey(x) === s.key);
        expect(s.values[at]).toBe(c ? c.headline!.overall : null);
      });
    }
  });

  test("leaves a Release a Configuration was not measured on empty, not zero", () => {
    const m3 = t.series.find((s) => s.key === "j514s/12c-18g")!;
    expect(m3.values[0]).toBeNull();
    expect(m3.values[1]).toBe(config(e2 as PerfExport, "j514s/12c-18g").headline!.overall);
  });

  test("as chart rows, holds every value of every series", () => {
    const rows = rowsOf(t);
    expect(rows.map((r) => r.release)).toEqual(t.releases);
    for (const s of t.series) expect(rows.map((r) => r[s.key])).toEqual(s.values);
  });

  test("of a category draws that category's figure", () => {
    const gpu = trendOf(exports, categoryOf("GPU"));
    const want = config(e3 as PerfExport, "j414c/12c-38g").headline!.categories!.find((c) => c.name === "GPU")!.figure;
    expect(gpu.series[1].values[2]).toBe(want);
  });

  test("draws at most six series, one per dash", () => {
    const many: PerfExport = {
      ...(e3 as PerfExport),
      configurations: Array.from({ length: 8 }, (_, i) => ({ ...config(e3 as PerfExport, "j314s/10c-16g"), cpu_cores: i + 1 })),
    };
    const t8 = trendOf([many], overallOf);
    expect(t8.series).toHaveLength(8);
    expect(drawn(t8).series).toHaveLength(maxSeries);
  });

  test("draws what labd answered with Volunteers' Macs hidden: no Volunteer-only Configuration", () => {
    expect(trendOf([e3 as PerfExport], overallOf).series.some((s) => s.key === "j413/8c-10g")).toBe(true);
    expect(trendOf([e3hidden as PerfExport], overallOf).series.some((s) => s.key === "j413/8c-10g")).toBe(false);
  });
});

describe("the change on a Release", () => {
  test("is in points from the Release before, with its way", () => {
    const { before, rows } = changeOn(exports, "6.18.3-aurora4");
    expect(before).toBe("6.18.2-aurora3");
    const m1 = rows.find((r) => r.key === "j314s/10c-16g")!;
    expect(m1.value).toBe(config(e3 as PerfExport, m1.key).headline!.overall);
    expect(m1.before).toBe(config(e2 as PerfExport, m1.key).headline!.overall);
    expect(m1.points).toBeCloseTo(m1.value! - m1.before!, 1);
    expect(m1.way).toBe(m1.points! > 0 ? "better" : m1.points! < 0 ? "worse" : "same");
  });

  test("has none for a Configuration the Release before did not measure, nor on the oldest Release", () => {
    const { rows } = changeOn(exports, "6.18.2-aurora3");
    expect(rows.find((r) => r.key === "j514s/12c-18g")!.points).toBeNull();
    const oldest = changeOn(exports, "6.18.1-aurora2");
    expect(oldest.before).toBeNull();
    expect(oldest.rows.every((r) => r.points === null && r.way === null)).toBe(true);
  });

  test("of a Release labd did not answer is nothing", () => {
    expect(changeOn(exports, "6.0.0")).toEqual({ before: null, rows: [] });
  });
});

describe("a benchmark across Releases", () => {
  test("starts at its Base and computes 100 × (score / base − 1) to one decimal", () => {
    const { rows, unit } = metricAcross(exports, "j314s/10c-16g", "coremark-single");
    expect(unit).toBe("iterations/s");
    expect(rows[0].change).toBe(0);
    const base = rows[0].score!;
    for (const r of rows) {
      expect(r.change).toBe(Math.round(1000 * (r.score! / base - 1)) / 10);
    }
  });

  test("scores what labd measured, and its macOS value", () => {
    const { rows } = metricAcross(exports, "j414c/12c-38g", "7zip");
    const m = config(e3 as PerfExport, "j414c/12c-38g").headline!.metrics!.find((x) => x.metric === "7zip")!;
    expect(rows[2]).toMatchObject({ release: "6.18.3-aurora4", score: m.omarchy, macos: m.macos });
  });

  test("turns the way round for a benchmark where lower is better", () => {
    const { rows, higher } = metricAcross(exports, "j314s/10c-16g", "power-idle");
    expect(higher).toBe(false);
    for (const r of rows.slice(1)) {
      if (r.change! < 0) expect(r.way).toBe("better");
      if (r.change! > 0) expect(r.way).toBe("worse");
    }
  });

  test("has no change for a Release with no score, and its Base is the first that has one", () => {
    const { rows } = metricAcross(exports, "j414c/12c-38g", "llama-gen-cpu");
    expect(rows[3]).toMatchObject({ score: null, change: null, way: null });
    const late = metricAcross(exports, "j514s/12c-18g", "7zip");
    expect(late.rows[0]).toMatchObject({ score: null, change: null });
    expect(late.rows[1].change).toBe(0);
  });

  test("has no change from a Base of zero", () => {
    const zero = structuredClone(exports);
    for (const e of zero) {
      for (const m of config(e, "j314s/10c-16g").headline!.metrics!) if (m.metric === "7zip") m.omarchy = e === zero[3] ? 0 : 5;
    }
    expect(metricAcross(zero, "j314s/10c-16g", "7zip").rows.map((r) => r.change)).toEqual([null, null, null, null]);
  });
});

describe("each Mac", () => {
  const releases = ["6.18.1-aurora2", "6.18.2-aurora3", "6.18.3-aurora4", "6.18.4-aurora7"];

  test("draws its own Overall on each Release, by name", () => {
    const t = macTrend(macs.macs as MacPerf[], releases, true);
    expect(t.series.map((s) => s.key)).toEqual(["m1-pro", "m2-air", "m2-max", "m3-pro"]);
    const m = (macs.macs as MacPerf[]).find((x) => x.name === "m2-max" && x.release === "6.18.3-aurora4")!;
    expect(t.series.find((s) => s.key === "m2-max")!.values[2]).toBe(m.overall);
  });

  test("leaves Volunteers' Macs out when they are hidden", () => {
    const t = macTrend(macs.macs as MacPerf[], releases, false);
    expect(t.series.map((s) => s.key)).not.toContain("m2-air");
  });
});

describe("words", () => {
  test.each([
    [92.43, "92.4%"],
    [100, "100.0%"],
    [null, "–"],
  ])("a figure %s is %s", (v, want) => {
    expect(figure(v)).toBe(want);
  });

  test.each([
    [19483.53, "19,484"],
    [59.25, "59.3"],
    [6.418, "6.42"],
    [null, "–"],
  ])("a value %s is %s", (v, want) => {
    expect(value(v)).toBe(want);
  });

  test.each([
    [3, "+3.0%"],
    [-2, "−2.0%"],
    [0, "±0.0%"],
    [null, "—"],
  ])("a change %s is %s", (v, want) => {
    expect(signed(v)).toBe(want);
  });

  test.each([
    [79.4, 1],
    [79.5, 2],
    [84, 2],
    [85, 3],
    [90, 4],
    [94.4, 4],
    [95, 5],
    [130, 5],
  ])("a figure %s is in heat band %s", (v, band) => {
    expect(heatBand(v)).toBe(band);
  });

  test("a short name is the chip and the cores", () => {
    expect(shortName({ name: "MacBook Pro (14-inch, M3 Pro, Nov 2023)", cpu_cores: 12, gpu_cores: 18 })).toBe("M3 Pro 12/18");
    expect(shortName({ name: "Mac mini (M1, 2020)", cpu_cores: 8, gpu_cores: 8 })).toBe("M1 8/8");
  });
});
