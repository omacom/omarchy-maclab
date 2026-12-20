"use server";

import { fixturesOn } from "@/lib/fixtures";
import { type Done, lease, mark, overrideWindow, queue, release, reset, unqueue } from "@/lib/fleet/played";
import type { AvailabilityBody } from "@/components/my-macs/types";
import { type FormAnswer, notReached } from "@/lib/forms";

// What Fleet and a Mac's page ask of labd, as server actions: the Lease
// (POST and DELETE /api/devices/{name}/lease), a job (POST /api/jobs), a Hard
// or Proving reset (POST /api/devices/{name}/reset), a Maintainer's marks
// (PATCH /api/devices/{name}, POST /api/devices/{name}/counted) and Admin's
// window (POST /api/macs/{name}/window), called by the web's labd client
// (ticket 143) with the viewer's Web pass. Until it lands they answer as labd
// would from the fixtures, and refuse anywhere else: labd, never the page,
// decides whether the viewer may.

export type { Done };

const reMac = /^[a-z0-9][a-z0-9-]{0,40}$/;
const reJob = /^[0-9]{1,12}$/;
const reHandle = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const noSuchMac: Done = { done: false, said: "The lab has no such Mac." };
const off: Done = { done: false, said: notReached };

export async function takeLease(mac: string, hours: number): Promise<Done> {
  if (!fixturesOn()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  if (!Number.isInteger(hours) || hours < 0 || hours > 24) return { done: false, said: "A Lease's length is a number of hours, up to 24." };
  return lease(mac, hours);
}

export async function endLease(mac: string, force = false, why = ""): Promise<Done> {
  if (!fixturesOn()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  return release(mac, force, why.trim().slice(0, 200));
}

export type JobAsked =
  | { kind: "run"; tests: string[] }
  | { kind: "boot"; kernel: string; cmdline: string }
  | { kind: "compare"; before: string; after: string; tier: string }
  | { kind: "performance"; release: string };

export async function queueJob(mac: string, asked: JobAsked): Promise<Done> {
  if (!fixturesOn()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  if (asked.kind === "boot" && !asked.kernel.trim()) return { done: false, said: "Say which kernel to boot." };
  if (asked.kind === "compare" && (!asked.before.trim() || !asked.after.trim())) return { done: false, said: "A Compare needs a set before and a set after." };
  if (asked.kind === "performance" && !asked.release.trim()) return { done: false, said: "Say which Release to measure again." };
  return queue(mac, asked.kind);
}

export async function undoJob(id: string): Promise<Done> {
  if (!fixturesOn()) return off;
  if (!reJob.test(id)) return { done: false, said: "No such job." };
  return unqueue(id);
}

export async function hardReset(mac: string): Promise<Done> {
  if (!fixturesOn()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  return reset(mac);
}

export async function provingReset(mac: string, port: string): Promise<Done> {
  if (!fixturesOn()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  if (!["left", "middle", "right"].includes(port)) return { done: false, said: "A Proving reset names a cable: left, middle or right." };
  return reset(mac, port);
}

export async function markHandle(mac: string, handle: string): Promise<Done> {
  if (!fixturesOn()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  const h = handle.trim().replace(/^@/, "");
  if (!reHandle.test(h)) return { done: false, said: "That is not a GitHub handle." };
  return mark(mac, { handle: h });
}

export async function markCounted(mac: string, counted: boolean): Promise<Done> {
  if (!fixturesOn()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  return mark(mac, { counted });
}

// The Admin's override of a Volunteer's Mac's Availability window, in the
// form labd's editor answers (AvailabilityBody), for the enrollment the page
// showed (device_id), as a form's answer.
export async function changeWindow(mac: string, deviceId: string, body: AvailabilityBody): Promise<FormAnswer> {
  if (!fixturesOn()) return { refused: notReached };
  if (!reMac.test(mac)) return { refused: noSuchMac.said };
  if (!["always", "custom", "closed"].includes(body?.mode)) return { refused: "An Availability window is always, custom or closed." };
  if (typeof deviceId !== "string" || !deviceId) return { refused: `The page showed no enrollment of ${mac}: nothing has changed.` };
  const d = await overrideWindow(mac, { ...body, device_id: deviceId });
  return d.done ? { done: true } : { refused: d.said };
}
