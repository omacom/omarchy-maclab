"use server";

import { cancel, retry } from "../fixtures";

// Cancel and Retry, as server actions: labd's POST /api/jobs/{id}/cancel and
// /retry, called by the web's labd client (ticket 143) with the viewer's Web
// pass. Until it lands they answer as labd would from the fixtures: labd,
// never the page, decides whether the viewer may.

export type Done = { done: true; id: string } | { done: false; sentence: string };

export async function cancelJob(id: string): Promise<Done> {
  return cancel(id) ? { done: true, id } : { done: false, sentence: `You may not cancel job ${id}.` };
}

export async function retryJob(id: string): Promise<Done> {
  const again = retry(id);
  return again ? { done: true, id: again } : { done: false, sentence: `You may not retry job ${id}.` };
}
