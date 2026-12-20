"use server";

import { cancel, retry, undo } from "../fixtures";

// Cancel and Retry, as server actions: labd's POST /api/jobs/{id}/cancel and
// /retry, called by the web's labd client (ticket 143) with the viewer's Web
// pass. Until it lands they answer as labd would from the fixtures: labd,
// never the page, decides whether the viewer may.

export type Done = { done: true; id: string } | { done: false; sentence: string };

export async function cancelJob(id: string): Promise<Done> {
  return (await cancel(id)) ? { done: true, id } : { done: false, sentence: `You may not cancel job ${id}.` };
}

// undoRetry cancels the job a Retry queued, only while it waits.
export async function undoRetry(id: string): Promise<Done> {
  return (await undo(id)) ? { done: true, id } : { done: false, sentence: `Job ${id} has started: cancel it from its page.` };
}

export async function retryJob(id: string): Promise<Done> {
  const again = await retry(id);
  return again ? { done: true, id: again } : { done: false, sentence: `You may not retry job ${id}.` };
}
