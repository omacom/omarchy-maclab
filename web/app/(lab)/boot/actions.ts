"use server";

import { redirect } from "next/navigation";
import type { Reply } from "@/components/ask-twice";
import { fixtureViewer, forWrite } from "@/lib/fixture-labd";
import { type BootForm, crashSpec, holderOf, specOf, submit } from "./data";

export type BootReply = { sentence: string } | null;

const jobPage = (id: string) => `/jobs/${encodeURIComponent(id)}`;

// Boot it: the job the form asks for, queued, then its page; or why not.
export async function bootIt(form: BootForm): Promise<BootReply> {
  const viewer = fixtureViewer();
  const spec = specOf(form, await holderOf(viewer));
  if (!spec.ok) return { sentence: spec.sentence };
  const queued = forWrite(await submit(viewer, spec.spec), viewer, "/boot");
  if (!queued.ok) return { sentence: queued.sentence };
  redirect(jobPage(queued.data.id));
}

// The Crash test, once its sentence is confirmed on the page.
export async function crashIt(mac: string, confirm: boolean): Promise<Reply> {
  if (!confirm) return { ok: false, sentence: "A Crash test is sent once its sentence is confirmed." };
  if (!mac) return { ok: false, sentence: "Choose a Mac." };
  const viewer = fixtureViewer();
  const queued = forWrite(await submit(viewer, crashSpec(mac, await holderOf(viewer))), viewer, "/boot");
  if (!queued.ok) return queued;
  redirect(jobPage(queued.data.id));
}
