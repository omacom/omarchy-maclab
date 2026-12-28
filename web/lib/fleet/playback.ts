import type { GlobeMac, GlobeSpan } from "./globe";

export const healthNames = {
  available: "Available",
  running: "Running",
  leased: "Leased",
  attention: "Needs attention",
  macos: "macOS",
  switching: "Restarting",
  offline: "Offline",
  unknown: "No reading",
};
export type Health = keyof typeof healthNames;
export const statuses = Object.keys(healthNames) as Health[];

// One primary light per physical Mac. A job keeps its blue light during
// reboots. A lease is still shown on the outer ring when a Mac goes offline.
export function healthOf(m: GlobeMac): Health {
  if (m.stateClass === "unknown") return "unknown";
  if (["hands", "recovering", "baseline"].includes(m.stateClass)) return "attention";
  if (m.job || m.stateClass === "running") return "running";
  if (m.switching) return "switching";
  if (m.macosSeen) return "macos";
  if (m.online === false || m.stateClass === "offline") return "offline";
  if (m.borrower || m.state === "Leased") return "leased";
  if (m.stateClass === "paused") return "attention";
  return m.stateClass === "ready" ? "available" : "unknown";
}

const states: Record<string, [string, string]> = {
  idle: ["Free", "ready"],
  busy: ["Running a job", "running"],
  needs_hands: ["Needs hands", "hands"],
  recovering: ["Recovering", "recovering"],
  baseline: ["Needs baseline", "baseline"],
  paused: ["Paused", "paused"],
  offline: ["Not seen", "offline"],
  unknown: ["No reading", "unknown"],
};

// First item strictly after the cursor. Intervals are half-open, so the
// next owner or state wins exactly at a handoff.
export function upperBound<T>(items: T[], at: number, time: (v: T) => number) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (time(items[mid]) <= at) low = mid + 1;
    else high = mid;
  }
  return low;
}

function active(spans: GlobeSpan[] = [], at: number) {
  const span = spans[upperBound(spans, at, (i) => i.start_ms) - 1];
  return span && span.end_ms > at ? span : undefined;
}

export function fleetAt(macs: GlobeMac[], at: number): GlobeMac[] {
  return macs
    .filter((m) => !m.joined || at >= m.joined)
    .map((m) => {
      const status = active(m.history, at)?.state;
      const lease = active(m.leases, at);
      const [state, stateClass] = states[status ?? "unknown"] ?? states.unknown;
      const leased = lease && status === "idle";
      return {
        ...m,
        state: leased ? "Leased" : state,
        stateClass: leased ? "ready" : stateClass,
        online: status === "idle" ? true : status === "offline" ? false : undefined,
        borrower: lease?.borrower,
        borrowerKey: lease?.borrower_key,
        expires: undefined,
        extended: undefined,
        until: undefined,
        job: undefined,
        activity: undefined,
        canLease: false,
        warning: undefined,
        edit: undefined,
        macosSeen: undefined,
        switching: undefined,
        restart: undefined,
        restartFailed: undefined,
        memoryKiB: undefined,
      };
    });
}

export const day = 86400000;
export type Change = { time: number; text: string; kind: Health | "joined" };
export const changeTime = (e: Change) => e.time;

export function changesOf(macs: GlobeMac[], from: number, to: number) {
  const changes: Change[] = [];
  for (const mac of macs) {
    function add(time: number, kind: Change["kind"], words: string) {
      if (time > from && time < to && (!mac.joined || time >= mac.joined)) {
        changes.push({ time, kind, text: mac.name + " " + words });
      }
    }
    if (mac.joined) add(mac.joined, "joined", "joined the fleet");
    for (const [i, s] of (mac.history ?? []).entries()) {
      const previous = mac.history?.[i - 1];
      const was = previous?.end_ms === s.start_ms ? previous.state : undefined;
      switch (s.state) {
        case "busy":
          add(s.start_ms, "running", "started a job");
          if (s.end_ms < to && mac.history?.[i + 1]?.start_ms === s.end_ms) add(s.end_ms, "running", "finished a job");
          break;
        case "idle":
          if (was !== "busy") add(s.start_ms, "available", was === "offline" ? "came online" : "reported idle");
          break;
        case "offline":
          add(s.start_ms, "offline", "went offline");
          break;
        default:
          add(s.start_ms, "attention", "· " + (states[s.state]?.[0] ?? "Needs attention"));
      }
    }
    for (const [i, s] of (mac.leases ?? []).entries()) {
      const previous = mac.leases?.[i - 1];
      const next = mac.leases?.[i + 1];
      const renewed = previous?.end_ms === s.start_ms && previous.borrower_key === s.borrower_key && previous.borrower === s.borrower;
      const person = s.borrower ? "@" + s.borrower : "";
      add(s.start_ms, "leased", renewed ? "· Lease renewed" : person ? "leased by " + person : "leased");
      if (next?.start_ms !== s.end_ms) add(s.end_ms, "leased", "· Lease ended");
    }
  }
  return changes.sort((a, b) => a.time - b.time);
}

export function binsOf(changes: Change[], from: number, to: number, count: number) {
  const bars = Array.from({ length: count }, () => ({ count: 0, totals: new Map<Change["kind"], number>() }));
  for (const e of changes) {
    const bar = bars[Math.floor(((e.time - from) / (to - from)) * count)];
    if (!bar) continue;
    bar.count++;
    bar.totals.set(e.kind, (bar.totals.get(e.kind) ?? 0) + 1);
  }
  return bars;
}
