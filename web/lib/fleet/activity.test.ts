import { expect, test } from "vitest";
import { arrivals, currentJob, feedOf, phaseOf, totals } from "./activity";
import type { GlobeMac } from "./globe";
import { fleetAt } from "./playback";

const active = { id: "job-1", phase: "testing", at_ms: 100 };
const mac: GlobeMac = {
  name: "desk",
  host: "ada",
  lab: true,
  chip: "M1",
  picture: "air-m1",
  state: "Running",
  stateClass: "running",
  joined: 11,
  job: "job-1",
  activity: [active],
};
test("activity distinguishes a milestone, result, cancellation, and replay from live work", () => {
  const before = feedOf([mac]);
  const after = feedOf([{ ...mac, activity: [{ ...active, phase: "done", at_ms: 145, outcome: "pass" }] }]);
  expect(arrivals(before, after, 110, 150).map((e) => e.signal)).toEqual(["pass"]);
  expect(arrivals(after, after, 140, 155)).toEqual([]);
  expect(arrivals([], after, 100000, 100001)).toEqual([]);
  expect(phaseOf(mac)).toBe("testing");
  expect(phaseOf({ ...mac, stateClass: "recovering" })).toBe("recovering");
  expect(fleetAt([mac], 20)[0].activity).toBeUndefined();
  for (const [outcome, signal] of [
    ["canceled", "neutral"],
    ["unknown", "neutral"],
    ["tests_failed", "fail"],
    ["boot_failed", "fail"],
  ]) {
    expect(feedOf([{ ...mac, activity: [{ ...active, phase: "done", outcome }] }])[0].signal).toBe(signal);
  }
});
test("utilization counts Macs once even when a build overlaps another visible job", () => {
  expect(
    totals([
      {
        job: active.id,
        state_class: "running",
        globe: { city: "", online: true, activity: [active, { ...active, id: "job-2", phase: "building" }], passed_tests: 16 },
      },
      { job: "", state_class: "ready", globe: { city: "", online: true, passed_tests: 3 } },
    ]),
  ).toEqual({ busy: 1, count: 2, jobs: 2, passed: 19 });
});

test("a build can be followed while waiting for a Mac, and a live on-device job takes precedence", () => {
  const build = { id: "build", phase: "building", at_ms: 101 };
  expect(totals([{ job: "", state_class: "offline", globe: { city: "", online: false, activity: [build] } }])).toEqual({
    busy: 0, count: 1, jobs: 1, passed: 0,
  });
  const both = { ...mac, activity: [build, active] };
  expect(currentJob(both)).toBe(active.id);
  expect(phaseOf(both)).toBe("testing");
  expect(currentJob({ ...both, job: undefined, activity: [build] })).toBe(build.id);
  expect(currentJob(fleetAt([both], 50)[0])).toBeUndefined();
});
