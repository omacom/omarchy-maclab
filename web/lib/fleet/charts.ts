// The two charts' shapes: boot latency per Mac over time, and the fleet
// timeline with the time the lab did not hear a Mac as Unknown.

import type { BootLatency, BootSample, FleetTimeline, TimelineState } from "./types";

export const stateWords: Record<TimelineState | "unknown", string> = {
  busy: "Busy",
  idle: "Idle",
  needs_hands: "Needs hands",
  recovering: "Recovering",
  unknown: "Unknown",
};

const brisbane = new Intl.DateTimeFormat("en-US", {
  timeZone: "Australia/Brisbane",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dayOnly = new Intl.DateTimeFormat("en-US", { timeZone: "Australia/Brisbane", month: "short", day: "numeric" });
const clockOnly = new Intl.DateTimeFormat("en-GB", { timeZone: "Australia/Brisbane", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// "Dec 15, 12:00", in the lab's time zone.
export const stamp = (ms: number) => brisbane.format(new Date(ms));
export const dayOf = (ms: number) => dayOnly.format(new Date(ms));
export const clockOf = (ms: number) => clockOnly.format(new Date(ms));

// Linear interpolation on a nonempty, ascending list.
export function percentile(sorted: number[], fraction: number) {
  const at = (sorted.length - 1) * fraction;
  const left = Math.floor(at);
  return sorted[left] + (sorted[Math.ceil(at)] - sorted[left]) * (at - left);
}

type Boot = BootSample & { t: number };

function summary(boots: Boot[]) {
  if (!boots.length) return null;
  const times = boots.map(b => b.seconds).sort((a, b) => a - b);
  const median = percentile(times, 0.5);
  const slowest = boots.reduce((a, b) => a.seconds >= b.seconds ? a : b);
  return {
    low: percentile(times, 0.1),
    median,
    peak: slowest.seconds > median * 1.5 ? slowest.seconds : null,
    high: percentile(times, 0.9),
    latest: boots[0],
    slowest,
  };
}

export function bootRows(data: BootLatency) {
  return data.macs.map(({ name, samples }) => {
    const boots = samples.map(b => ({ ...b, t: Date.parse(b.time) })).sort((a, b) => b.t - a.t);
    return { name, boots, count: boots.length, stats: summary(boots) };
  }).sort((a, b) => (b.stats?.median ?? -1) - (a.stats?.median ?? -1) || a.name.localeCompare(b.name));
}

export type BootRow = ReturnType<typeof bootRows>[number];

// Give each Mac (or day) equal weight. A single hung boot can skew even
// the 90th percentile of a short sample. Keep marks over three times the
// typical median at the edge, without changing the figures we report.
export function bootTicks(rows: Pick<BootRow, "stats" | "count">[], daily = false) {
  const medians = rows.flatMap(r => r.stats ? [r.stats.median] : []).sort((a, b) => a - b);
  if (!medians.length) return [0, 5, 10];
  const limit = 3 * medians[Math.floor((medians.length - 1) / 2)];
  let top = 0;
  for (const { stats, count } of rows) {
    if (!stats) continue;
    const { median, latest, slowest, high, peak } = stats;
    const values = daily
      ? [median, peak ?? median]
      : [median, latest.seconds, count < 5 ? slowest.seconds : high];
    for (const value of values) {
      if (value <= limit) top = Math.max(top, value);
    }
  }
  // Leave a tick beyond the extremes. Two five-second intervals keep
  // a small day-to-day change in proportion.
  for (let power = 1; ; power *= 10) {
    for (const step of [power, 1.5 * power, 2 * power, 2.5 * power, 5 * power]) {
      if (!Number.isInteger(step) || (daily && step < 5)) continue;
      let first = daily ? Math.max(0, Math.ceil(medians[0] / step) - 1) : 0;
      const above = Math.floor(top / step) + 1;
      if (daily && above - first === 1 && medians[0] - first * step < above * step - top) first = Math.max(0, first - 1);
      const last = Math.max(first + 2, above);
      if (last - first <= 4) return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
    }
  }
}

const day = 86_400_000;
const offset = 10 * 3600_000; // Brisbane, UTC+10 all year.
const midnight = (t: number) => Math.floor((t + offset) / day) * day - offset;

export function bootDays(data: BootLatency, row: BootRow) {
  const grouped = new Map<number, Boot[]>();
  for (const boot of row.boots) {
    const t = midnight(boot.t);
    if (!grouped.has(t)) grouped.set(t, []);
    grouped.get(t)!.push(boot);
  }
  const days = [];
  for (let t = midnight(Date.parse(data.from)); t < Date.parse(data.to); t += day) {
    const boots = grouped.get(t) ?? [];
    const stats = summary(boots);
    days.push({ t, count: boots.length, stats, median: stats?.median ?? null, peak: stats?.peak ?? null });
  }
  return days;
}

export type Span = { start: number; end: number; state: TimelineState | "unknown" };

// Measure in monospace characters. Leave a character between clocks and
// reserve the last three for "now". The date sits on its own line.
export function timelineTicks(from: number, to: number, width: number) {
  const ticks: { t: number; clock: string; date: string; x: number; anchor: "start" | "middle"; right: number }[] = [];
  const step = day / 4;
  const start = midnight(from);
  const first = start + Math.ceil((from - start) / step) * step;
  for (let t = first; t < to; t += step) {
    const x = (t - from) / (to - from) * width;
    const clock = clockOf(t);
    const date = t === midnight(t) ? dayOf(t) : "";
    const size = Math.max(clock.length, date.length);
    const anchor = x < size / 2 ? "start" : "middle";
    const left = anchor === "start" ? x : x - size / 2;
    const right = left + size;
    if (right + 1 > width - 3) continue;
    // Give midnight and its date priority over a crowded earlier clock.
    const previous = ticks.at(-1);
    if (previous && previous.right + 1 > left) {
      if (!date) continue;
      ticks.pop();
    }
    ticks.push({ t, clock, date, x, anchor, right });
  }
  return ticks;
}

// spans are a Mac's intervals over the rolling window in order, with the
// gaps between them as Unknown.
export function spans(t: FleetTimeline, intervals: FleetTimeline["macs"][number]["intervals"]): Span[] {
  const from = Date.parse(t.from);
  const to = Date.parse(t.to);
  const sorted = intervals
    .map((i) => ({ start: Math.max(from, Date.parse(i.start)), end: Math.min(to, Date.parse(i.end)), state: i.state }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  let at = from;
  for (const i of sorted) {
    if (i.start > at) out.push({ start: at, end: i.start, state: "unknown" });
    out.push(i);
    at = Math.max(at, i.end);
  }
  if (at < to) out.push({ start: at, end: to, state: "unknown" });
  return out;
}
