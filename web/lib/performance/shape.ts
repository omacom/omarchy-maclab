// labd's performance answers shaped for the charts and their tables. Each
// chart and its table read one shape, so every figure a chart draws is in
// its table, as labd gave it.

import type { MacPerf, PerfExport, PerfExportConfig } from "./types";

// A figure as the pages print it: labd's number to one decimal, with its
// unit. A chart's tooltip and its table both say it so.
export function figure(v: number | null | undefined, unit = "%"): string {
  if (v === null || v === undefined) return "–";
  const text = v.toFixed(1).replace("-", "−");
  return unit === "%" ? `${text}%` : `${text} ${unit}`;
}

// A measured value as labd's pages print it: grouped thousands, two places
// under 10, one under 100, none above.
export function value(v: number | null | undefined): string {
  if (v === null || v === undefined) return "–";
  const a = Math.abs(v);
  const places = a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places }).replace("-", "−");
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

export type Series = { key: string; label: string; name: string; values: (number | null)[] };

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

// trendOf draws each Configuration's pick (its Overall, or a category's
// figure) across the Releases of exports, newest first as labd lists them.
export function trendOf(exports: PerfExport[], pick: (c: PerfExportConfig) => number | null | undefined): Trend {
  const ordered = oldestFirst(exports);
  const series = new Map<string, Series>();
  ordered.forEach((e, at) => {
    for (const c of e.configurations ?? []) {
      const key = configKey(c);
      if (!series.has(key)) {
        series.set(key, { key, label: shortName(c), name: c.name, values: ordered.map(() => null) });
      }
      series.get(key)!.values[at] = pick(c) ?? null;
    }
  });
  return { releases: ordered.map((e) => e.release!.kernel), series: [...series.values()] };
}

export function overallOf(c: PerfExportConfig): number | null {
  return c.headline?.overall ?? null;
}

export function categoryOf(name: string) {
  return (c: PerfExportConfig) => c.headline?.categories?.find((x) => x.name === name)?.figure ?? null;
}

// rowsOf is a trend as a chart's data: one row per Release, keyed by series.
export function rowsOf(t: Trend): Record<string, string | number | null>[] {
  return t.releases.map((release, at) => {
    const row: Record<string, string | number | null> = { release };
    for (const s of t.series) row[s.key] = s.values[at];
    return row;
  });
}

// drawn are the series a chart draws: the first six, each with its own
// dash. The table lists them all.
export function drawn(t: Trend): Trend {
  return { ...t, series: t.series.slice(0, maxSeries) };
}

// The direction of a change, for its colour; its sign and words always go
// with it.
export type Way = "better" | "worse" | "same";

export type ChangeRow = { key: string; label: string; name: string; value: number | null; before: number | null; points: number | null; way: Way | null };

// changeOn is each Configuration's Overall on the Release shown, and how
// many points it moved from the Release before it among exports.
export function changeOn(exports: PerfExport[], release: string): { before: string | null; rows: ChangeRow[] } {
  const at = exports.findIndex((e) => e.release?.kernel === release);
  if (at < 0) return { before: null, rows: [] };
  const older = exports[at + 1] ?? null;
  const rows = (exports[at].configurations ?? []).map((c): ChangeRow => {
    const was = older?.configurations?.find((o) => configKey(o) === configKey(c));
    const value = overallOf(c);
    const before = was ? overallOf(was) : null;
    const points = value !== null && before !== null ? Math.round((value - before) * 10) / 10 : null;
    return {
      key: configKey(c),
      label: shortName(c),
      name: c.name,
      value,
      before,
      points,
      way: points === null ? null : points > 0 ? "better" : points < 0 ? "worse" : "same",
    };
  });
  return { before: older?.release?.kernel ?? null, rows };
}

// A signed change as the design writes it: "+3.0%", "−2.0%", "±0.0%".
export function signed(v: number | null, unit = "%"): string {
  if (v === null) return "—";
  const text = Math.abs(v).toFixed(1);
  const sign = v > 0 ? "+" : v < 0 ? "−" : "±";
  return unit === "%" ? `${sign}${text}%` : `${sign}${text} ${unit}`;
}

export type MetricRow = { release: string; score: number | null; macos: number | null; change: number | null; way: Way | null };

// metricAcross is one benchmark of one Configuration, Release by Release,
// oldest first: its score, its macOS value, and its change on the first
// Release that has a score, the Base: 100 × (score / base − 1), to one
// decimal. A baseline that is zero or missing has no change. A change is
// better when it goes the benchmark's way.
export function metricAcross(exports: PerfExport[], key: string, metric: string): { unit: string; higher: boolean; rows: MetricRow[] } {
  let unit = "";
  let higher = true;
  let base: number | null | undefined;
  const rows = oldestFirst(exports).map((e): MetricRow => {
    const c = e.configurations?.find((x) => configKey(x) === key);
    const m = c?.headline?.metrics?.find((x) => x.metric === metric && x.capacity === undefined);
    if (m) {
      unit = m.unit;
      higher = m.higher_is_better;
    }
    const score = m?.omarchy ?? null;
    if (base === undefined && score !== null) base = score;
    const change = base === undefined || base === null || base === 0 || score === null ? null : Math.round(1000 * (score / base - 1)) / 10;
    const way = change === null ? null : change === 0 ? "same" : change > 0 === higher ? "better" : "worse";
    return { release: e.release!.kernel, score, macos: m?.macos ?? null, change, way };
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
// labd answers it: without Volunteers' Macs when they are hidden.
export function macTrend(macs: MacPerf[], releases: string[], volunteers: boolean): Trend {
  const series = new Map<string, Series>();
  for (const m of macs) {
    if (!volunteers && m.kind === "Volunteer") continue;
    const at = releases.indexOf(m.release);
    if (at < 0) continue;
    if (!series.has(m.name)) {
      series.set(m.name, { key: m.name, label: m.name, name: `${m.name} · ${m.kind}`, values: releases.map(() => null) });
    }
    series.get(m.name)!.values[at] = m.overall;
  }
  return { releases, series: [...series.values()].sort((a, b) => a.key.localeCompare(b.key)) };
}

// spark is a series' values with the gaps left out, for a sparkline.
export function spark(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v !== null);
}
