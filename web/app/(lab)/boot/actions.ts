"use server";

import { headers } from "next/headers";
import { fixturesOn } from "@/lib/fixture-labd";
import { forWrite as answer } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";

import { redirect } from "next/navigation";
import type { Reply } from "@/components/ask-twice";
import { fixtureViewer, forWrite } from "@/lib/fixture-labd";
import { type BootForm, crashSpec, holderOf, load, specOf, submit } from "./data";

export type BootReply = { sentence: string } | { confirm: string } | null;

const jobPage = (id: string) => `/jobs/${encodeURIComponent(id)}`;

// Boot it: the job the form asks for, queued, then its page; or why not.
export async function bootIt(form: BootForm, confirmed = false): Promise<BootReply> {
  if (!fixturesOn()) return queue(form, confirmed);
  const viewer = fixtureViewer();
  const boot = await load({ viewer });
  if (!boot.ok) return { sentence: boot.sentence };
  const spec = specOf(form, await holderOf(viewer), boot.data.Offered);
  if (!spec.ok) return { sentence: spec.sentence };
  const queued = forWrite(await submit(viewer, spec.spec), viewer, "/boot");
  if (!queued.ok) return { sentence: queued.sentence };
  redirect(jobPage(queued.data.id));
}

// The Crash test, once its sentence is confirmed on the page.
export async function crashIt(mac: string, confirm: boolean): Promise<Reply> {
  if (!confirm) return { ok: false, sentence: "A Crash test is sent once its sentence is confirmed." };
  if (!mac) return { ok: false, sentence: "Choose a Mac." };
  if (!fixturesOn()) return queue(mac, true);
  const viewer = fixtureViewer();
  const queued = forWrite(await submit(viewer, crashSpec(mac, await holderOf(viewer))), viewer, "/boot");
  if (!queued.ok) return queued;
  redirect(jobPage(queued.data.id));
}

async function queue(form: BootForm | string, confirmed: boolean) {
  const viewer = await currentViewer();
  const from = await headers();
  const me = await answer(await callLabd(viewer, "GET /api/me", {}, from), viewer, "/boot");
  if (!me.ok) return me;
  const holder = me.data.person?.handle ?? "";
  const boot = await answer(await callLabd(viewer, "GET /api/boot", {}, from), viewer, "/boot");
  if (!boot.ok) return boot;
  const request = typeof form === "string"
    ? { ok: true as const, spec: crashSpec(form, holder) }
    : specOf(form, holder, boot.data.Offered);
  if (!request.ok) return request;
  if (typeof form !== "string" && !confirmed) {
    return { ok: true as const, confirm: `Boot ${form.mac} once and run its tests? Anyone using it loses their session.` };
  }
  const job = await answer(await callLabd(viewer, "POST /api/jobs", { body: request.spec }, from), viewer, "/boot");
  if (!job.ok) return job;
  redirect(jobPage(job.data.id));
}
