import { describe, expect, test } from "vitest";
import jobs from "@/test/fixtures/jobs/jobs.json";
import { jobKind, jobState, jobWhat, later, lineTone, newLines, says, stepOf, testVerdict } from "./job";
import type { Job } from "./types";

const all = jobs as Job[];
const job = (id: string) => structuredClone(all.find((j) => j.id === id)!);

describe("a job in words", () => {
  test.each([
    ["1047", "testing", "live"],
    ["1045", "Passed", "ok"],
    ["1044", "Panicked", "bad"],
    ["1043", "Tests failed", "warn"],
    ["1042", "Canceled", "dim"],
  ])("job %s is %s", (id, words, tone) => {
    expect(jobState(job(id))).toEqual({ words, tone });
  });

  test("an outcome labd has no word for says itself", () => {
    expect(jobState({ ...job("1045"), outcome: "brand_new" })).toEqual({ words: "brand new", tone: "dim" });
  });

  test.each([
    ["1047", "Boot 6.18.4-aurora7", "boot"],
    ["1046", "Boot kernel 3f9c2e1b7d04", "boot"],
    ["1044", "Build and boot 6.19.0-rc2-aurora1", "build"],
    ["1041", "Baseline", "baseline"],
    ["1040", "Compare current and set-48", "compare"],
    ["1039", "Performance run of Release 6.18.4-aurora7", "performance"],
  ])("job %s is %s", (id, what, kind) => {
    expect(jobWhat(job(id))).toBe(what);
    expect(jobKind(job(id))).toBe(kind);
  });

  test("a running job says its latest event, a finished one its summary", () => {
    expect(says(job("1047"))).toBe("gpu-smoke: pass (127s)");
    expect(says(job("1045"))).toBe(job("1045").summary);
  });

  test("a test's verdict", () => {
    expect(testVerdict({ name: "a", passed: true, exit_code: 0, seconds: 16.4 })).toEqual({ words: "pass (16s)", tone: "ok" });
    expect(testVerdict({ name: "a", passed: false, exit_code: 1, seconds: 3 })).toEqual({ words: "fail (exit 1)", tone: "bad" });
    expect(testVerdict({ name: "a", passed: false, exit_code: 0, seconds: 3, timed_out: true }).words).toBe("timed out");
  });

  test("the stepper: where a job is, and where a failed one stopped", () => {
    expect(stepOf(job("1046"))).toEqual({ at: 0, failed: false });
    expect(stepOf(job("1047"))).toEqual({ at: 2, failed: false });
    expect(stepOf(job("1045"))).toEqual({ at: 3, failed: false });
    expect(stepOf(job("1044"))).toEqual({ at: 1, failed: true });
    expect(stepOf(job("1043"))).toEqual({ at: 2, failed: true });
  });

  test("log lines take the design's colours", () => {
    expect(lineTone("acquired m2-max under ada's Lease")).toBe("event");
    expect(lineTone("staged 6.18.4-aurora7 as the next boot")).toBe("loading");
    expect(lineTone("boot-health: pass (17s)")).toBe("ok");
    expect(lineTone("done: panicked")).toBe("bad");
    expect(lineTone("gpu-smoke: running")).toBe("output");
  });
});

describe("a running job followed live", () => {
  const running = job("1047");
  const before = { ...running, events: running.events!.slice(0, 5), updated: running.events![4].time };
  const now = running;

  test("takes each newer answer whole", () => {
    expect(later(before, now)).toBe(now);
  });

  test("drops an answer that crossed a newer one on the way, so no line goes missing", () => {
    expect(later(now, before)).toBe(now);
  });

  test("after a reconnect, adds exactly the lines it missed: none twice, none skipped", () => {
    const shown = later(before, now);
    const added = newLines(before.events, shown.events);
    expect(added).toEqual(running.events!.slice(5));
    expect([...before.events!, ...added]).toEqual(running.events);
    expect(newLines(shown.events, later(shown, structuredClone(now)).events)).toEqual([]);
  });

  test("takes the finished answer of the same length, which is newer", () => {
    const finished = { ...now, state: "done", outcome: "pass", updated: new Date(Date.parse(now.updated) + 1000).toISOString() };
    expect(later(now, finished)).toBe(finished);
  });

  test("never takes another job's answer", () => {
    expect(later(now, job("1045"))).toBe(now);
  });
});
