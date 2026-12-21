"use server";

import { cancel, retry, undo } from "../fixtures";

import { fixturesOn } from "@/lib/fixtures";
import { connected, write } from "@/lib/fleet/read";

async function request(id: string, kind: "cancel" | "retry" | "undo"): Promise<Done> {
  if (!connected() || !id || id === "." || id === "..") return { done: false, sentence: "No such job." };
  const back = "/jobs/" + encodeURIComponent(id);
  if (kind === "retry") {
    const r = await write(back, "POST /api/jobs/{id}/retry", { params: { id } });
    return r.ok ? { done: true, id: r.data.id } : { done: false, sentence: r.sentence };
  }
  const r = await write(back, "POST /api/jobs/{id}/cancel", { params: { id }, query: { queued: kind === "undo" ? "true" : undefined } });
  return r.ok ? { done: true, id } : { done: false, sentence: r.sentence };
}

export type Done = { done: true; id: string } | { done: false; sentence: string };

export async function cancelJob(id: string): Promise<Done> {
  if (!fixturesOn()) return request(id, "cancel");
  return (await cancel(id)) ? { done: true, id } : { done: false, sentence: `You may not cancel job ${id}.` };
}

// undoRetry cancels the job a Retry queued, only while it waits.
export async function undoRetry(id: string): Promise<Done> {
  if (!fixturesOn()) return request(id, "undo");
  return (await undo(id)) ? { done: true, id } : { done: false, sentence: `Job ${id} has started: cancel it from its page.` };
}

export async function retryJob(id: string): Promise<Done> {
  if (!fixturesOn()) return request(id, "retry");
  const again = await retry(id);
  return again ? { done: true, id: again } : { done: false, sentence: `You may not retry job ${id}.` };
}
