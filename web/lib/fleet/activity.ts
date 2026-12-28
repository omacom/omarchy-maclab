import type { GlobeMac } from "./globe";
import type { Schemas } from "@/lib/labd/contract";

export type JobSignal = Schemas["GlobeJob"];
export type Signal = "join" | "pass" | "fail" | "job" | "neutral" | "attention";
export type EventLine = { id: string; time: number; name: string; text: string; signal: Signal; job?: string };

const phases: Record<string, string> = {
  building: "Building",
  staging: "Staging",
  booting: "Booting",
  testing: "Testing",
  collecting: "Collecting results",
  restoring: "Restoring",
  recovering: "Recovering",
  running: "Running",
};
// A build can be visible before labd reserves the physical Mac.
// Prefer its on-device job when other builds overlap it.
function currentActivity(mac: GlobeMac) {
  return mac.activity?.find((j) => j.phase !== "done" && (!mac.job || j.id === mac.job));
}
export function currentJob(mac: GlobeMac) {
  return mac.job || currentActivity(mac)?.id;
}
export function phaseOf(mac: GlobeMac) {
  if (mac.stateClass === "recovering") return "recovering";
  return currentActivity(mac)?.phase ?? (mac.job || mac.stateClass === "running" ? "running" : undefined);
}
export const phaseName = (phase: string) => phases[phase] ?? "Running";

export function totals(rows: { job: string; state_class: string; globe?: Schemas["GlobePlace"] }[]) {
  let busy = 0,
    jobs = 0,
    passed = 0;
  for (const row of rows) {
    const active = row.globe?.activity?.filter((j) => j.phase !== "done") ?? [];
    jobs += active.length + Number(!!row.job && !active.some((j) => j.id === row.job));
    if (active.length || row.job || row.state_class === "running") busy++;
    passed += row.globe?.passed_tests ?? 0;
  }
  return { busy, jobs, passed, count: rows.length };
}

function outcome(j: JobSignal): [Signal, string] {
  if (j.phase !== "done") return ["job", phaseName(j.phase)];
  if (j.outcome === "pass") return ["pass", "Job passed"];
  if (j.outcome === "canceled") return ["neutral", "Job canceled"];
  if (!j.outcome || ["unknown", "incomplete"].includes(j.outcome)) return ["neutral", "Job inconclusive"];
  return ["fail", "Job failed"];
}

export function feedOf(macs: GlobeMac[]): EventLine[] {
  const feed: EventLine[] = [];
  for (const m of macs) {
    if (m.joined) feed.push({ id: m.name + "/" + m.joined, name: m.name, text: "Joined the Fleet", time: m.joined, signal: "join" });
    for (const j of m.activity ?? []) {
      const [signal, text] = outcome(j);
      feed.push({ id: j.id + "/" + j.phase, name: m.name, time: j.at_ms, text, signal, job: j.id });
    }
  }
  return feed.sort((a, b) => b.time - a.time);
}

// Treat the initial render, filter changes and reconnects as snapshots.
// An event is only new once, even when live updates and navigation coincide.
export function arrivals(previous: EventLine[], feed: EventLine[], since: number, now: number) {
  const seen = new Set(previous.map((e) => e.id));
  return feed.filter((e) => !seen.has(e.id) && e.time >= Math.max(since - 1000, now - 60000) && e.time <= now + 1000);
}
