// The two charts' shapes: boot latency per Mac over time, and the fleet
// timeline with the time the lab did not hear a Mac as Unknown.

import type { BootLatency, FleetTimeline, TimelineState } from "./types";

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

export type LatencySeries = { name: string; points: { t: number; s: number; job: string }[] };

export function latencySeries(l: BootLatency): LatencySeries[] {
  return l.macs
    .map((m) => ({ name: m.name, points: m.samples.map((p) => ({ t: Date.parse(p.time), s: p.seconds, job: p.job })).sort((a, b) => a.t - b.t) }))
    .filter((s) => s.points.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Midnight in Brisbane of each day from from to to, for the axis.
export function dayTicks(from: number, to: number): number[] {
  const day = 24 * 3600_000;
  const offset = 10 * 3600_000;
  const first = Math.ceil((from + offset) / day) * day - offset;
  const out: number[] = [];
  for (let t = first; t <= to; t += day) out.push(t);
  return out;
}

export type Span = { start: number; end: number; state: TimelineState | "unknown" };

// spans are a Mac's intervals over the timeline's day in order, with the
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

// spread moves end labels apart, so that no two names overlap: each label's
// value is pushed up or down until it is gap away from its neighbours, and
// what comes back is how far each moved, by name, in the values' units.
export function spread(ends: { name: string; value: number }[], gap: number): Record<string, number> {
  const sorted = ends.toSorted((a, b) => a.value - b.value);
  const at = sorted.map((e) => e.value);
  for (let i = 1; i < at.length; i++) at[i] = Math.max(at[i], at[i - 1] + gap);
  const over = Math.max(0, at.length ? (at[at.length - 1] - sorted[sorted.length - 1].value) / 2 : 0);
  return Object.fromEntries(sorted.map((e, i) => [e.name, at[i] - over - e.value]));
}
