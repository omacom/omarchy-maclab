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
  segments,
  shortName,
  signed,
  spark,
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

  test("as chart rows, holds every value of every series, each in one run", () => {
    const { rows, runs } = rowsOf(t);
    expect(rows.map((r) => r.release)).toEqual(t.releases);
    t.series.forEach((s, at) => {
      const mine = runs.filter((r) => r.series === at);
      const drawn = rows.map((row) => mine.map((r) => row[r.key]).find((v) => v !== null) ?? null);
      expect(drawn).toEqual(s.values);
    });
  });

  test("joins two Releases only like with like, and breaks the line where they are not", () => {
    // j414c's llama-gen-cpu fell back on 6.18.4-aurora7: one row fewer.
    const m2max = t.series.find((s) => s.key === "j414c/12c-38g")!;
    expect(m2max.joined).toEqual([false, true, true, false]);
    expect(segments(m2max)).toEqual([
      [0, 2],
      [3, 3],
    ]);
    const m1pro = t.series.find((s) => s.key === "j314s/10c-16g")!;
    expect(m1pro.joined).toEqual([false, true, true, true]);
    // The fallback is AI's; CPU's rows are the same, so CPU's line goes on.
    expect(trendOf(exports, categoryOf("AI"), "AI").series.find((s) => s.key === "j414c/12c-38g")!.joined[3]).toBe(false);
    expect(trendOf(exports, categoryOf("CPU"), "CPU").series.find((s) => s.key === "j414c/12c-38g")!.joined[3]).toBe(true);
  });

  test("a sparkline keeps a break and a gap", () => {
    expect(spark({ values: [1, 2, null, 4, 5], joined: [false, true, false, false, true] })).toEqual([[1, 2], [4, 5]]);
    expect(spark({ values: [1, 2, 3], joined: [false, true, false] })).toEqual([[1, 2], [3]]);
  });

  test("keeps the adjacent pair apart and joins the earlier qualified Release labd compared", () => {
    const data = structuredClone(exports);
    const head = config(data[0], "j314s/10c-16g").headline!;
    head.trend_from = "6.18.2-aurora3";
    expect(trendOf(data, overallOf).series[0].joined[3]).toBe(false);
    expect(trendOf(data, overallOf).series[0].bridges).toEqual([[1, 3]]);
    expect(changeOn(data, data[0].release!.kernel).rows[0].from).toBe("6.18.2-aurora3");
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

  test("the overview keeps the change neutral when labd gives no judgement", () => {
    const data = structuredClone(exports);
    const head = data[1].configurations![0].headline!;
    delete head.overall_way;
    expect(changeOn(data, data[1].release!.kernel).rows[0].way).toBeNull();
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

  test("gives no change where the two Releases are not like with like", () => {
    const { rows } = changeOn(exports, "6.18.4-aurora7");
    const m2max = rows.find((r) => r.key === "j414c/12c-38g")!;
    expect(m2max).toMatchObject({ unlike: true, points: null, way: null });
    expect(m2max.value).toBe(config(e4 as PerfExport, m2max.key).headline!.overall);
    expect(rows.find((r) => r.key === "j314s/10c-16g")!.unlike).toBe(false);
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

  test("tells a Storage row by its SSD capacity", () => {
    const rows = config(e3 as PerfExport, "j414c/12c-38g").headline!.metrics!.filter((m) => m.category === "Storage");
    expect(rows.every((m) => m.capacity === 2000)).toBe(true);
    const seq = metricAcross(exports, "j414c/12c-38g", `${rows[0].metric}@2000`);
    expect(seq.rows[2].score).toBe(rows[0].omarchy);
    expect(metricAcross(exports, "j414c/12c-38g", `${rows[0].metric}@1000`).rows.every((r) => r.score === null)).toBe(true);
  });

  test("gives no change on another count of Macs than the Base's", () => {
    const more = structuredClone(exports);
    for (const m of config(more[0], "j314s/10c-16g").headline!.metrics!) { m.macs = 2; m.unlike = true; delete m.base_change; }
    const { rows } = metricAcross(more, "j314s/10c-16g", "7zip");
    expect(rows[3]).toMatchObject({ unlike: true, change: null });
    expect(rows[2].unlike).toBe(false);
  });

  test("has no change from a Base of zero", () => {
    const zero = structuredClone(exports);
    for (const e of zero) {
      for (const m of config(e, "j314s/10c-16g").headline!.metrics!) if (m.metric === "7zip") { m.omarchy = e === zero[3] ? 0 : 5; delete m.base_change; }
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
    [19483.53, "19,483.53"],
    [59.25, "59.25"],
    [6.418, "6.418"],
    [1200, "1,200"],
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

test("identical counts never join a line or supply a delta that labd withheld", () => {
  const data = structuredClone(exports);
  const head = config(data[0], "j314s/10c-16g").headline!;
  delete head.overall_trend;
  expect(trendOf(data, overallOf).series[0].joined[3]).toBe(false);
  expect(changeOn(data, data[0].release!.kernel).rows[0].points).toBeNull();
});

test("the line and the change both start at the qualified Release across a measured Release without a verdict", () => {
  const data = structuredClone(exports);
  data[1].release!.verdict = data[0].release!.verdict;
  const from = data[2].release!.kernel;
  const head = data[0].configurations![0].headline!;
  head.trend_from = from;
  const t = trendOf(data, overallOf);
  expect(changeOn(data, t.releases[3]).rows[0].from).toBe(from);
  const mac = { name: "one", kind: "Lab-owned", chip: "M1", overall: 92 };
  const single = macTrend(t.releases.map((release, i) => ({ ...mac, release, trend_from: i === 3 ? from : undefined })), t.releases, true);
  for (const trend of [t, single]) {
    const { rows, runs } = rowsOf(trend);
    const line = runs.find(r => r.series === 0 && r.last === 3 && r.first !== 3)!;
    expect(line?.first).toBe(1);
    expect(rows[2][line.key]).toBeNull();
    expect(rows[1][line.key]).toBe(trend.series[0].values[1]);
    expect(rows[3][line.key]).toBe(trend.series[0].values[3]);
  }
});
