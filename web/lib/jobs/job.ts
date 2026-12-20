// A job in words, as labd's job pages put it (internal/server/page_jobs.go):
// its state, what it is, how long it took and what it found.

import type { Job, JobEvent, TestResult } from "./types";

// A state's tone picks its colour; the words always travel with it.
export type Tone = "live" | "ok" | "warn" | "bad" | "dim";

const outcomes: Record<string, [string, Tone]> = {
  pass: ["Passed", "ok"],
  tests_failed: ["Tests failed", "warn"],
  booted_unhealthy: ["Booted, unhealthy", "warn"],
  panicked: ["Panicked", "bad"],
  hung: ["Hung", "bad"],
  crashed_or_hung: ["Crashed or hung", "bad"],
  boot_failed: ["Boot failed", "bad"],
  lost_contact: ["Lost contact", "bad"],
  stage_failed: ["Staging failed", "warn"],
  build_failed: ["Build failed", "bad"],
  infra_error: ["Lab error", "warn"],
  canceled: ["Canceled", "dim"],
  incomplete: ["Incomplete", "warn"],
  unknown: ["Unknown", "warn"],
};

// The states a job passes through, in labd's words (internal/api/types.go).
export const jobStates = ["queued", "building", "staging", "booting", "testing", "collecting", "restoring", "done"];

export function isDone(job: Job): boolean {
  return job.state === "done";
}

// jobState is a job's state as its badge says it.
export function jobState(job: Job): { words: string; tone: Tone } {
  if (!isDone(job)) return { words: job.state, tone: "live" };
  const known = job.outcome ? outcomes[job.outcome] : undefined;
  if (known) return { words: known[0], tone: known[1] };
  return { words: job.outcome ? job.outcome.replaceAll("_", " ") : "done", tone: "dim" };
}

// The kinds a list filters by.
export const jobKinds = {
  boot: "Boot",
  build: "Build and boot",
  baseline: "Baseline",
  crash: "Crash test",
  installed: "Installed run",
  mesa: "Mesa test",
  compare: "Compare",
  performance: "Performance run",
} as const;

export type JobKind = keyof typeof jobKinds;

export function jobKind(job: Job): JobKind {
  const spec = job.spec;
  if (spec.baseline) return "baseline";
  if (spec.crash) return "crash";
  if (spec.installed_manifest) return "installed";
  if (spec.mesa) return "mesa";
  if (spec.compare) return "compare";
  if (spec.performance) return "performance";
  if (spec.source) return "build";
  return "boot";
}

const builtKernel = /^(?:staged|reusing|kernel) (\S+?)[: ]/;
const stagedKernel = /^staged (\S+) as/;

function sourceName(source: string): string {
  return source
    .replace(/^https:\/\//, "")
    .replace(/^github\.com\//, "")
    .replace(/\.git$/, "");
}

// jobWhat says in a few words what a job is: the kernel it boots, by its
// release once the lab knows it.
export function jobWhat(job: Job): string {
  const spec = job.spec;
  const events = job.events ?? [];
  switch (jobKind(job)) {
    case "baseline":
      return "Baseline";
    case "crash":
      return "Crash test";
    case "installed":
      return "Installed run";
    case "mesa":
      return "Mesa test";
    case "compare":
      return `Compare ${spec.compare!.before} and ${spec.compare!.after}`;
    case "performance":
      return `Performance run of Release ${spec.performance!.release}`;
  }
  if (job.result.boot_kernel) return `Boot ${job.result.boot_kernel}`;
  if (spec.source) {
    for (const e of events) {
      const m = builtKernel.exec(e.msg);
      if (m && !m[1].startsWith("owner") && !m[1].startsWith("build")) return `Build and boot ${m[1]}`;
    }
    return `Build and boot ${sourceName(spec.source)}`;
  }
  if (!spec.kernel) return "Boot the current kernel";
  for (const e of events) {
    const m = stagedKernel.exec(e.msg);
    if (m) return `Boot ${m[1]}`;
  }
  return `Boot kernel ${spec.kernel.slice(0, 12)}`;
}

// doneAt is when a finished job ended: its "done" event. What comes after,
// a Compare published or a Lease's end noted, moves updated, not the end.
export function doneAt(job: Job): string {
  const events = job.events ?? [];
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].msg.startsWith("done: ")) return events[i].time;
  }
  return job.updated;
}

// says is the job's summary, or while it runs its latest event.
export function says(job: Job): string {
  const events = job.events ?? [];
  if (!isDone(job) && events.length > 0) return events[events.length - 1].msg;
  return job.summary ?? "";
}

export function testVerdict(t: TestResult): { words: string; tone: Tone } {
  if (t.passed) return { words: `pass (${Math.round(t.seconds)}s)`, tone: "ok" };
  if (t.skipped) return { words: `skipped (not a pass): ${t.error ?? ""}`, tone: "dim" };
  if (t.timed_out) return { words: "timed out", tone: "bad" };
  if (t.error) return { words: `error: ${t.error}`, tone: "bad" };
  return { words: `fail (exit ${t.exit_code})`, tone: "bad" };
}

// testsAsked are the tests a boot runs, boot-health first, as one line; ""
// for a job that runs none of its own.
export function testsAsked(job: Job): string {
  const spec = job.spec;
  if (spec.crash || spec.baseline || spec.compare) return "";
  const names = ["boot-health"];
  for (const t of spec.tests ?? []) {
    const name = t.gui ? `${t.name} (gui)` : t.name;
    if (!names.includes(name)) names.push(name);
  }
  return names.join(", ");
}

// files are a job's files: its logs, then each test's.
export function jobFiles(job: Job): string[] {
  const out = [...(job.result.logs ?? [])];
  for (const t of job.result.tests ?? []) {
    for (const f of t.files ?? []) if (!out.includes(f)) out.push(f);
  }
  return out;
}

// newErrorsShown caps the kernel lines a job's page lists; the files have
// them all.
export const newErrorsShown = 60;

// later is which of two answers for one job to show: labd's events only
// ever grow, so an answer with fewer events, or older, is one that crossed
// a newer on the way and is dropped. Showing whole answers, never pieces of
// them, a log neither skips nor repeats a line across a reconnect.
export function later(shown: Job, came: Job): Job {
  if (came.id !== shown.id) return shown;
  const a = shown.events?.length ?? 0;
  const b = came.events?.length ?? 0;
  if (b !== a) return b > a ? came : shown;
  return Date.parse(came.updated) >= Date.parse(shown.updated) ? came : shown;
}

// newLines are the events of next that shown did not have, for a reader
// who follows the log: what a screen reader is told and the log appends.
export function newLines(shown: JobEvent[] | null, next: JobEvent[] | null): JobEvent[] {
  return (next ?? []).slice(shown?.length ?? 0);
}

// A log line's colour in the design's live log: acquisitions teal, loading
// amber, success green, failures red, the rest the body's.
export type LineTone = "event" | "loading" | "ok" | "bad" | "output";

export function lineTone(msg: string): LineTone {
  if (/^(acquired|queued)\b/.test(msg)) return "event";
  if (/^(staged|staging|rebooting|loading|build .* started|reusing)\b/.test(msg)) return "loading";
  if (/^done: pass\b|: pass\b|^booted\b|^returned to\b|^back on\b|: built$/.test(msg)) return "ok";
  if (/^done: (?!pass)|: fail\b|panic|no answer|Hard reset|timed out|^canceled\b/.test(msg)) return "bad";
  return "output";
}

// The steps a job's stepper shows, and where the job is on them.
export const steps = ["Stage", "Boot", "Test"] as const;

export function stepOf(job: Job): { at: number; failed: boolean } {
  const s = job.state;
  if (s === "queued" || s === "building" || s === "staging") return { at: 0, failed: false };
  if (s === "booting") return { at: 1, failed: false };
  if (s !== "done") return { at: 2, failed: false };
  if (job.outcome === "pass") return { at: steps.length, failed: false };
  // A finished job that did not pass failed at the step it last reached.
  const at = job.result.booted ? 2 : job.outcome === "stage_failed" || job.outcome === "build_failed" ? 0 : 1;
  return { at, failed: job.outcome !== "canceled" };
}
