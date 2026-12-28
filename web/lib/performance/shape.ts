// labd's performance answers shaped for the charts and their tables. Each
// chart and its table read one shape, so every figure a chart draws is in
// its table, as labd gave it.

import { byChip } from "@/lib/chips";
import type { MacPerf, PerfExport, PerfExportComparison, PerfExportConfig, PerfExportMetric } from "./types";

// A figure as the pages print it: labd's number to one decimal, with its
// unit. A chart's tooltip and its table both say it so.
export function figure(v: number | null | undefined, unit = "%"): string {
  if (v === null || v === undefined) return "–";
  const text = v.toFixed(1).replace("-", "−");
  return unit === "%" ? `${text}%` : `${text} ${unit}`;
}

// A measured value as labd gave it, every place kept, thousands grouped.
export function value(v: number | null | undefined): string {
  if (v === null || v === undefined) return "–";
  return v.toLocaleString("en-US", { maximumFractionDigits: 20 }).replace("-", "−");
}

// A row's identity, as labd keys it: its metric, and for Storage its SSD
// capacity in GB, "seq-read@1000".
export function rowKey(m: Pick<PerfExportMetric, "metric" | "capacity">): string {
  return m.capacity === undefined || m.capacity === null ? m.metric : `${m.metric}@${m.capacity}`;
}

// A Configuration's key, as its address has it: board/10c-16g.
export function configKey(c: { board: string; cpu_cores: number; gpu_cores: number }): string {
  return `${c.board}/${c.cpu_cores}c-${c.gpu_cores}g`;
}

// A Configuration in a few words, for a legend or a line's end: the chip of
// its name and its cores, "M1 Pro 10/16".
export function shortName(c: { name: string; cpu_cores: number; gpu_cores: number }): string {
  const chip = /\b(M\d+(?: (?:Pro|Max|Ultra))?)\b/.exec(c.name)?.[1] ?? c.name;
  return `${chip} ${c.cpu_cores}/${c.gpu_cores}`;
}

// A series: a value or nothing per Release, and whether each value is like
// with like with the one before it, so that a line joins them.
export type Series = { key: string; label: string; name: string; values: (number | null)[]; joined: boolean[]; bridges?: [number, number][]; chip?: string };

// A trend: the Releases oldest first, and a series per thing drawn, each
// with a value or nothing per Release.
export type Trend = { releases: string[]; series: Series[] };

// The six dash patterns that, with a line's colour and its end label, tell
// the series apart without colour. Solid first.
export const dashes = ["", "6 3", "2 3", "8 3 2 3", "1 2", "10 4"];

export const maxSeries = dashes.length;

function oldestFirst(exports: PerfExport[]): PerfExport[] {
  return exports.filter((e) => e.release).toReversed();
}

// trendOf draws each Configuration's pick (its Overall, or the category
// named's figure) across the Releases of exports, newest first as labd lists
// them, joining two Releases only where they are alike for it.
export function trendOf(exports: PerfExport[], pick: (c: PerfExportConfig) => number | null | undefined, category?: string): Trend {
  const ordered = oldestFirst(exports);
  const series = new Map<string, Series & { heads: (PerfExportComparison | null)[] }>();
  ordered.forEach((e, at) => {
    for (const c of e.configurations ?? []) {
      const key = configKey(c);
      if (!series.has(key)) {
        series.set(key, { key, label: shortName(c), name: c.name, values: ordered.map(() => null), joined: ordered.map(() => false), heads: ordered.map(() => null) });
      }
      const s = series.get(key)!;
      s.values[at] = pick(c) ?? null;
      s.heads[at] = c.headline ?? null;
    }
  });
  const releases = ordered.map((e) => e.release!.kernel);
  return {
    releases,
    series: [...series.values()].map(({ heads, ...s }) => {
      s.values.forEach((_, at) => {
        const head = heads[at];
        const trend = category ? head?.categories?.find((c) => c.name === category)?.trend : head?.overall_trend;
        if (trend != null) joinFrom(s, at, releases, head?.trend_from);
      });
      return s;
    }),
  };
}

export function overallOf(c: PerfExportConfig): number | null {
  return c.headline?.overall ?? null;
}

export function categoryOf(name: string) {
  return (c: PerfExportConfig) => c.headline?.categories?.find((x) => x.name === name)?.figure ?? null;
}

// A line a chart draws: one run of a series' joined values, under its own
// data key, "<series>.<run>".
export type Run = { series: number; key: string; first: number; last: number; bridge?: boolean };

// rowsOf is a trend as a chart's data: one row per Release, with a value
// under each run's key where the run has one, and the runs to draw.
export function rowsOf(t: Trend): { rows: Record<string, string | number | null>[]; runs: Run[] } {
  const runs = t.series.flatMap((s, at) => [
    ...segments(s).map(([first, last], n): Run => ({ series: at, key: `${s.key}.${n}`, first, last })),
    ...(s.bridges ?? []).map(([first, last]): Run => ({ series: at, key: `${s.key}.to${last}`, first, last, bridge: true })),
  ]);
  const rows = t.releases.map((release, i) => {
    const row: Record<string, string | number | null> = { release };
    for (const r of runs) row[r.key] = (r.bridge ? i === r.first || i === r.last : i >= r.first && i <= r.last) ? t.series[r.series].values[i] : null;
    return row;
  });
  return { rows, runs };
}

// drawn are the series a chart draws: the first six, each with its own
// dash. The table lists them all.
export function drawn(t: Trend): Trend {
  return { ...t, series: t.series.slice(0, maxSeries) };
}

// The direction of a change, for its colour; its sign and words always go
// with it.
export type Way = "better" | "worse" | "same";

// unlike: both Releases have a figure, but not like with like, so there is
// no change to give.
export type ChangeRow = { key: string; label: string; name: string; value: number | null; before: number | null; from: string | null; points: number | null; way: Way | null; unlike: boolean };

// changeOn is each Configuration's Overall on the Release shown, and how
// many points it moved from the qualified Release labd names.
export function changeOn(exports: PerfExport[], release: string): { before: string | null; rows: ChangeRow[] } {
  const at = exports.findIndex((e) => e.release?.kernel === release);
  if (at < 0) return { before: null, rows: [] };
  const rows = (exports[at].configurations ?? []).map((c): ChangeRow => {
    const from = c.headline?.trend_from ?? null;
    const older = exports.find((e) => e.release?.kernel === from);
    const was = older?.configurations?.find((o) => configKey(o) === configKey(c));
    const value = overallOf(c);
    const before = was ? overallOf(was) : null;
    const way = c.headline?.overall_way;
    const points = c.headline?.overall_trend ?? null;
    const unlike = value !== null && before !== null && points === null;
    return {
      key: configKey(c),
      label: shortName(c),
      name: c.name,
      value,
      before,
      from,
      points,
      way: points !== null && (way === "better" || way === "worse" || way === "same") ? way : null,
      unlike,
    };
  });
  return { before: rows.find((r) => r.from)?.from ?? null, rows };
}

// A signed change as the design writes it: "+3.0%", "−2.0%", "±0.0%".
export function signed(v: number | null, unit = "%"): string {
  if (v === null) return "—";
  const text = Math.abs(v).toFixed(1);
  const sign = v > 0 ? "+" : v < 0 ? "−" : "±";
  return unit === "%" ? `${sign}${text}%` : `${sign}${text} ${unit}`;
}

// unlike: a score on Macs other than the Base's, so no change is given.
export type MetricRow = { release: string; score: number | null; macos: number | null; change: number | null; way: Way | null; unlike: boolean };

// The change from the Base is absent where labd could not compare the rows.
export function metricAcross(exports: PerfExport[], key: string, row: string): { unit: string; higher: boolean; rows: MetricRow[] } {
  let unit = "";
  let higher = true;
  const rows = oldestFirst(exports).map((e): MetricRow => {
    const head = e.configurations?.find((x) => configKey(x) === key)?.headline;
    const m = head?.metrics?.find((x) => rowKey(x) === row);
    if (m) {
      unit = m.unit;
      higher = m.higher_is_better;
    }
    const score = m?.omarchy ?? null;
    const unlike = m?.unlike ?? false;
    const change = m?.base_change ?? null;
    const way = change === null ? null : change === 0 ? "same" : change > 0 === higher ? "better" : "worse";
    return { release: e.release!.kernel, score, macos: m?.macos ?? null, change, way, unlike };
  });
  return { unit, higher, rows };
}

// heatBand is the design's band of a figure, 1 to 5: up to 79, 80 to 84, 85
// to 89, 90 to 94, 95 and over, by the integer the cell prints.
export function heatBand(v: number): 1 | 2 | 3 | 4 | 5 {
  const n = Math.round(v);
  return n >= 95 ? 5 : n >= 90 ? 4 : n >= 85 ? 3 : n >= 80 ? 2 : 1;
}

// macTrend draws each Mac's Overall across the Releases, oldest first, as
// labd answers it: without Volunteers' Macs when they are hidden. Only
// labd names a Release from which a line may be drawn.
export function macTrend(macs: MacPerf[], releases: string[], volunteers: boolean): Trend {
  const series = new Map<string, Series>();
  for (const m of macs) {
    if (!volunteers && m.kind === "Volunteer") continue;
    const at = releases.indexOf(m.release);
    if (at < 0) continue;
    if (!series.has(m.name)) {
      series.set(m.name, { key: m.name, label: m.name, name: `${m.name} · ${m.kind}`, chip: m.chip ?? "", values: releases.map(() => null), joined: releases.map(() => false) });
    }
    series.get(m.name)!.values[at] = m.overall;
  }
  for (const m of macs) {
    const s = series.get(m.name);
    const at = releases.indexOf(m.release);
    if (s && at >= 0) joinFrom(s, at, releases, m.trend_from);
  }
  return { releases, series: byChip([...series.values()].sort((a, b) => a.key.localeCompare(b.key)), (s) => s.chip ?? "").flatMap(([, macs]) => macs) };
}

// Keep a non-adjacent comparison on its own stroke. A Release between
// the endpoints may have a figure and a comparison of its own.
function joinFrom(s: Series, at: number, releases: string[], from?: string | null) {
  const start = from ? releases.indexOf(from) : -1;
  if (start < 0 || start >= at || s.values[start] === null || s.values[at] === null) return;
  if (start === at - 1) s.joined[at] = true;
  else (s.bridges ??= []).push([start, at]);
}

// segments are a series' runs of joined values, as [first, last] indexes: a
// line is drawn along each, and none across a break.
export function segments(s: Pick<Series, "values" | "joined">): [number, number][] {
  const out: [number, number][] = [];
  s.values.forEach((v, at) => {
    if (v === null) return;
    if (s.joined[at] && out.length) out[out.length - 1][1] = at;
    else out.push([at, at]);
  });
  return out;
}

// spark is a series' runs of joined values, for a sparkline: each run its
// own stroke, so a gap or a change of basis stays a gap.
export function spark(s: Pick<Series, "values" | "joined">): number[][] {
  return segments(s).map(([a, b]) => s.values.slice(a, b + 1) as number[]);
}
