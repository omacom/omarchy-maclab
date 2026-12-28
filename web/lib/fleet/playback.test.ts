import { expect, test } from "vitest";
import { groupFleet, leaseRoutes, type GlobeMac } from "./globe";
import { binsOf, changesOf, changeTime, fleetAt, healthOf, upperBound } from "./playback";
import { cityOf } from "./cities";

const mac: GlobeMac = {
  name: "desk",
  host: "owner",
  city: cityOf("1850147"),
  lab: true,
  chip: "M3",
  picture: "air-13",
  state: "Free",
  stateClass: "ready",
  online: true,
  canLease: true,
  joined: 10,
  edit: { device_id: "current", city: "1850147", avatar: true },
  history: [
    { start_ms: 10, end_ms: 20, state: "idle" },
    { start_ms: 20, end_ms: 30, state: "busy" },
    { start_ms: 30, end_ms: 40, state: "offline" },
    { start_ms: 50, end_ms: 60, state: "needs_hands" },
  ],
  leases: [
    { start_ms: 16, end_ms: 25, state: "leased", borrower: "kai" },
    { start_ms: 25, end_ms: 35, state: "leased", borrower: "aya" },
  ],
};

test("one primary health reading per Mac, including a job or lost contact under a lease", () => {
  expect(fleetAt([mac], 9)).toEqual([]);
  expect([10, 16, 20, 30, 40, 50, 60].map((t) => healthOf(fleetAt([mac], t)[0]))).toEqual([
    "available",
    "leased",
    "running",
    "offline",
    "unknown",
    "attention",
    "unknown",
  ]);
  expect(healthOf({ ...mac, stateClass: "paused" })).toBe("attention");
  expect(healthOf({ ...mac, online: false, borrower: "kai" })).toBe("offline");
  expect(healthOf({ ...mac, stateClass: "running", borrower: "kai" })).toBe("running");
});

test("replay is read only, omits current job and lease information and preserves recording gaps", () => {
  const [historic] = fleetAt([{ ...mac, borrower: "now", until: "10pm", expires: 900, job: "today" }], 49);
  expect(historic).toMatchObject({
    online: undefined,
    borrower: undefined,
    until: undefined,
    expires: undefined,
    job: undefined,
    edit: undefined,
    canLease: false,
    state: "No reading",
  });
  expect(mac.canLease).toBe(true);
});

test("a handoff changes the outer ring and route at the event instant using only currently shared pins", () => {
  const people = [{ handle: "kai", city: cityOf("4736286") }, { handle: "aya" }];
  const before = groupFleet(fleetAt([mac], 24), people, true);
  expect(before.places.reduce((sum, p) => sum + p.count, 0)).toBe(1);
  expect(leaseRoutes(before.places)).toHaveLength(1);
  const after = groupFleet(fleetAt([mac], 25), people, true);
  expect(after.unplaced[0].name).toBe("@aya");
  expect(after.unplaced[0].leases).toHaveLength(1);
  expect(leaseRoutes(after.places)).toHaveLength(0);
  expect(fleetAt([mac], 35)[0].borrower).toBeUndefined();
});

test("event stepping skips ties and playback ends are not invented release events", () => {
  const events = changesOf([mac], 0, 35);
  expect(events[0].text).toBe("desk joined the fleet");
  expect(events[upperBound(events, 10, changeTime)].text).toBe("desk leased by @kai");
  expect(events.some((e) => e.text.endsWith("finished a job"))).toBe(true);
  expect(events.some((e) => e.time >= 35)).toBe(false);
  expect(binsOf(events, 0, 35, 10).reduce((total, bar) => total + bar.count, 0)).toBe(events.length);
});

test("a Lease can outlive a reading without filling a recording gap", () => {
  const [gap] = fleetAt([{ ...mac, history: [] }], 19);
  expect(gap.borrower).toBe("kai");
  expect(gap.state).toBe("No reading");
  expect(healthOf(gap)).toBe("unknown");
});

test("macOS is distinct from availability, and live controls stay out of playback", () => {
  const current = { ...mac, online: false, macosSeen: 1234, restart: { ticket: "a1", target: "omarchy" } };
  expect(healthOf(current)).toBe("macos");
  expect(healthOf({ ...current, stateClass: "hands" })).toBe("attention");
  expect(healthOf({ ...current, job: "busy" })).toBe("running");
  expect(healthOf({ ...current, switching: "omarchy" })).toBe("switching");
  const [past] = fleetAt([{ ...current, switching: "omarchy", restartFailed: true }], 35);
  expect(healthOf(past)).toBe("offline");
  expect([past.macosSeen, past.restart, past.restartFailed, past.switching].every((value) => value === undefined)).toBe(true);
});
