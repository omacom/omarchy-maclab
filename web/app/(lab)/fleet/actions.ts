"use server";

import { fixturesOn } from "@/lib/fixtures";
import { type Done, lease, mark, overrideWindow, queue, release, reset, unqueue } from "@/lib/fleet/played";
import type { AvailabilityBody } from "@/components/my-macs/types";
import { type FormAnswer, notReached } from "@/lib/forms";

import { connected, write } from "@/lib/fleet/read";
import { undoRetry } from "../jobs/[id]/actions";

function answer(r: { ok: true } | { ok: false; sentence: string }, said: string): Done {
  return r.ok ? { done: true, said } : { done: false, said: r.sentence };
}

export type { Done };

const reMac = /^[a-z0-9][a-z0-9-]{0,40}$/;
const reJob = /^[a-zA-Z0-9_-]{1,128}$/;
const reHandle = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const noSuchMac: Done = { done: false, said: "The lab has no such Mac." };
const off: Done = { done: false, said: notReached };

export async function takeLease(mac: string, hours: number): Promise<Done> {
  if (!fixturesOn() && !connected()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  if (!Number.isInteger(hours) || hours < 0 || hours > 24) return { done: false, said: "A Lease's length is a number of hours, up to 24." };
  if (fixturesOn()) return lease(mac, hours);
  const me = await write("/fleet", "GET /api/me", {});
  if (!me.ok || !me.data.person) return me.ok ? off : { done: false, said: me.sentence };
  const result = await write("/fleet", "POST /api/devices/{name}/lease", {
    params: { name: mac },
    body: { holder: me.data.leases?.find((lease) => lease.mac === mac)?.holder ?? me.data.person.handle, ttl_sec: hours * 3600 },
  });
  return answer(result, result.ok ? `You hold the Lease on ${mac} until ${result.data.expires}. ${result.data.warning ?? ""}` : "");
}

export async function endLease(mac: string, force = false, why = ""): Promise<Done> {
  if (!fixturesOn() && !connected()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  const reason = why.trim().slice(0, 200);
  if (fixturesOn()) return release(mac, force, reason);
  const r = await write("/fleet", "DELETE /api/devices/{name}/lease", {
    params: { name: mac },
    query: { force: force ? "true" : undefined, why: reason },
  });
  return answer(r, "Lease ended.");
}

export type JobAsked =
  | { kind: "run"; tests: string[] }
  | { kind: "boot"; kernel: string; cmdline: string }
  | { kind: "compare"; before: string; after: string; tier: string }
  | { kind: "performance"; release: string };

export async function queueJob(mac: string, asked: JobAsked): Promise<Done> {
  if (!fixturesOn() && !connected()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  if (asked.kind === "boot" && !asked.kernel.trim()) return { done: false, said: "Say which kernel to boot." };
  if (asked.kind === "compare" && (!asked.before.trim() || !asked.after.trim()))
    return { done: false, said: "A Compare needs a set before and a set after." };
  if (asked.kind === "performance" && !asked.release.trim()) return { done: false, said: "Say which Release to measure again." };
  if (fixturesOn()) return queue(mac, asked.kind);
  const r =
    asked.kind === "performance"
      ? await write("/fleet", "POST /api/perf/rerun", { body: { mac, release: asked.release.trim() } })
      : asked.kind === "compare"
        ? await write("/fleet", "POST /api/compares", {
            body: { mac, before: asked.before.trim(), after: asked.after.trim(), tier: asked.tier },
          })
        : await write("/fleet", "POST /api/jobs", {
            body:
              asked.kind === "boot"
                ? { device: mac, kernel: asked.kernel.trim(), cmdline: asked.cmdline }
                : { device: mac, tests: asked.tests.map((name) => ({ name, builtin: name })) },
          });
  return r.ok ? { done: true, said: "Queued job " + r.data.id + ".", job: r.data.id } : { done: false, said: r.sentence };
}

export async function undoJob(id: string): Promise<Done> {
  if (!fixturesOn() && !connected()) return off;
  if (!reJob.test(id)) return { done: false, said: "No such job." };
  if (fixturesOn()) return unqueue(id);
  const r = await undoRetry(id);
  return r.done ? { done: true, said: "Job canceled." } : { done: false, said: r.sentence };
}

export async function hardReset(mac: string, confirm = ""): Promise<Done> {
  if (!fixturesOn() && !connected()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  if (fixturesOn())
    return confirm ? reset(mac) : { done: false, said: "", confirm: `Hard reset: ${mac} is forced to restart now, whatever it is doing` };
  const r = await write("/fleet", "POST /api/macs/{name}/hard-reset", { params: { name: mac }, body: { confirm } });
  if (!r.ok) return { done: false, said: r.sentence };
  if ("confirm" in r.data) return { done: false, said: r.data.confirm, confirm: r.data.confirm };
  return { done: true, said: `A Hard reset went to ${mac}.` };
}

export async function provingReset(mac: string, port: string): Promise<Done> {
  if (!fixturesOn() && !connected()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  if (!["left", "middle", "right"].includes(port)) return { done: false, said: "A Proving reset names a cable: left, middle or right." };
  if (fixturesOn()) return reset(mac, port);
  const r = await write("/fleet", "POST /api/devices/{name}/reset", { params: { name: mac }, query: { prove: port } });
  return answer(r, "Proving reset completed on the " + port + " cable.");
}

export async function markHandle(mac: string, handle: string, replace = false, refresh = false): Promise<Done> {
  if (!fixturesOn() && !connected()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  const h = handle.trim().replace(/^@/, "");
  if (!reHandle.test(h)) return { done: false, said: "That is not a GitHub handle." };
  if (fixturesOn()) return mark(mac, { handle: h });
  return answer(
    await write("/fleet", "PATCH /api/devices/{name}", { params: { name: mac }, body: refresh ? { refresh: true } : { handle: h, replace } }),
    "Mac handle changed.",
  );
}

export async function markCounted(mac: string, counted: boolean): Promise<Done> {
  if (!fixturesOn() && !connected()) return off;
  if (!reMac.test(mac)) return noSuchMac;
  if (fixturesOn()) return mark(mac, { counted });
  return answer(
    await write("/fleet", "POST /api/devices/{name}/counted", { params: { name: mac }, body: { counted } }),
    "Counted mark changed.",
  );
}

// The Admin's override of a Volunteer's Mac's Availability window, in the
// form labd's editor answers (AvailabilityBody), for the enrollment the page
// showed (device_id), as a form's answer.
export async function changeWindow(mac: string, deviceId: string, body: AvailabilityBody): Promise<FormAnswer> {
  if (!fixturesOn() && !connected()) return { refused: notReached };
  if (!reMac.test(mac)) return { refused: noSuchMac.said };
  if (!["always", "custom", "closed"].includes(body?.mode)) return { refused: "An Availability window is always, custom or closed." };
  if (typeof deviceId !== "string" || !deviceId) return { refused: `The page showed no enrollment of ${mac}: nothing has changed.` };
  if (!fixturesOn()) {
    const { mode, day, from, to } = body;
    const r = await write("/fleet", "POST /api/macs/{name}/window", {
      params: { name: mac },
      body: { device_id: deviceId, mode, day, from, to },
    });
    return r.ok ? { done: true } : { refused: r.sentence };
  }
  const d = await overrideWindow(mac, { ...body, device_id: deviceId });
  return d.done ? { done: true } : { refused: d.said };
}

export async function capture(name: string): Promise<Done> {
  if (fixturesOn() || !connected()) return off;
  if (!reMac.test(name)) return noSuchMac;
  return answer(await write("/fleet", "POST /api/devices/{name}/screenshot", { params: { name } }), "Screen captured.");
}

export async function atMac(name: string): Promise<Done> {
  if (fixturesOn() || !connected()) return off;
  if (!reMac.test(name)) return noSuchMac;
  return answer(await write("/fleet", "POST /api/devices/{name}/macos/at-mac", { params: { name } }), "The lab knows you are at the Mac.");
}

export async function finishJob(id: string, action: "done" | "publish" | "report"): Promise<Done> {
  if (fixturesOn() || !connected()) return off;
  if (!reJob.test(id)) return { done: false, said: "No such job." };
  const back = "/jobs/" + id;
  const params = { id };
  switch (action) {
    case "done":
      return answer(await write(back, "POST /api/compares/{id}/done", { params }), "Hands-on step done.");
    case "publish":
      return answer(await write(back, "POST /api/compares/{id}/publish", { params }), "Compare published.");
    case "report":
      return answer(await write(back, "POST /api/jobs/{id}/publish", { params }), "Report published.");
    default:
      return off;
  }
}
