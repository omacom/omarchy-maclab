import { describe, expect, test } from "vitest";
import { bootDays, bootRows, bootTicks, percentile, spans } from "@/lib/fleet/charts";

const from = "2026-12-18T14:00:00Z";
const to = "2026-12-21T14:00:00Z";
const mac = (name: string, seconds: number[]) => ({
  name, samples: seconds.map((seconds, i) => ({ seconds, time: new Date(Date.parse(from) + i * 60000).toISOString(), job: String(i) })),
});

test("percentiles interpolate between adjacent boots", () => {
  expect(percentile([10, 20, 30, 40], 0.1)).toBe(13);
  expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
  expect(percentile([10, 20, 30, 40], 0.9)).toBe(37);
});

test("slowest median first, then name, keeping sparse and empty Macs", () => {
  const rows = bootRows({ from, to, macs: [mac("z", []), mac("b", [26, 32]), mac("a", [29]), mac("c", [58, 55, 58, 59, 493])] });
  expect(rows.map(r => r.name)).toEqual(["c", "a", "b", "z"]);
  expect(rows[0].stats).toMatchObject({ median: 58, latest: { seconds: 493 }, slowest: { seconds: 493 } });
  expect(rows[2].stats?.median).toBe(29);
  expect(rows[3].stats).toBeNull();
  expect(bootTicks(rows).at(-1)).toBeGreaterThan(58);
  expect(bootTicks(rows).at(-1)).toBeLessThan(100);
  expect(bootTicks(bootRows({ from, to, macs: [mac("a", [30,30,30,30,30,30,30,30,30,30,55])] })).at(-1)).toBeGreaterThan(55);
});

test("Brisbane midnight starts a new day, with gaps and a separate slowest mark", () => {
  const m = mac("a", [30, 493, 31, 32]);
  m.samples[3].time = "2026-12-20T14:00:00Z";
  const data = { from, to, macs: [m] };
  const days = bootDays(data, bootRows(data)[0]);
  expect(days.map(d => d.median)).toEqual([31, null, 32]);
  expect(days.map(d => d.peak)).toEqual([493, null, null]);
  expect(days[0].count).toBe(3);
  expect(bootTicks(days, true).at(-1)).toBeLessThan(60);
});

describe("spans", () => {
  const t = { from: "2026-12-18T14:00:00Z", to: "2026-12-19T14:00:00Z", macs: [] };
  test("fills the gaps with Unknown, start and end included", () => {
    const got = spans(t, [{ start: "2026-12-18T16:00:00Z", end: "2026-12-18T18:00:00Z", state: "busy" }]);
    expect(got.map((s) => s.state)).toEqual(["unknown", "busy", "unknown"]);
    expect(new Date(got[2].end).toISOString()).toBe("2026-12-19T14:00:00.000Z");
  });
  test("is one Unknown for a Mac the lab never heard", () => {
    expect(spans(t, []).map((s) => s.state)).toEqual(["unknown"]);
  });
});

test("the overview ends on a round tick and quiet days have room either side", () => {
  const data = { from, to, macs: [mac("a", [60, 61, 62])] };
  const rows = bootRows(data);
  expect(bootTicks(rows)).toEqual([0, 20, 40, 60, 80]);
  expect(bootTicks(bootDays(data, rows[0]), true)).toEqual([55, 60, 65]);
  for (const s of [0, 1, 9, 20, 39, 59, 99, 493, 1500]) {
    const ticks = bootTicks(bootRows({ from, to, macs: [mac("a", [s])] }));
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(ticks.length).toBeLessThanOrEqual(5);
    expect(ticks.at(-1)).toBeGreaterThan(s);
    expect(ticks.every((t, i) => t === i * ticks[1])).toBe(true);
  }
});
