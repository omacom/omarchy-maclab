"use server";

import { headers } from "next/headers";
import type { Reply } from "@/components/ask-twice";
import { fixturesOn } from "@/lib/fixtures";
import { forWrite } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";

export async function rerun(mac: string, release: string, confirm: boolean): Promise<Reply> {
  if (!confirm) return { ok: true, confirm: `Run Performance again on ${mac} for Release ${release}? A successful run replaces its values.` };
  if (fixturesOn()) return { ok: true, done: true };
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "POST /api/perf/rerun", { body: { mac, release } }, await headers());
  const result = await forWrite(called, viewer, "/performance");
  if (!result.ok) return result;
  return { ok: true, done: true, said: `Queued job ${result.data.id}.` };
}
