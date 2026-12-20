"use server";

import { fixtureViewer } from "@/lib/fixtures";
import answers from "@/test/fixtures/jobs/answers.json";

// Cancel and Retry, as server actions: labd's POST /api/jobs/{id}/cancel and
// /retry, called by the web's labd client (ticket 143) with the viewer's Web
// pass. Until it lands they answer as labd would from the fixtures: labd,
// never the page, decides whether the viewer may.

export type Done = { done: true; id: string } | { done: false; sentence: string };

type Reply = { status: number; acts?: { cancel: boolean; retry: boolean } };

function reply(id: string): Reply {
  const byId: Record<string, Reply> = answers.job[fixtureViewer()];
  return byId[id] ?? byId["*"];
}

// A job queued by Retry in this run of the web: its Undo cancels it.
const queued = new Set<string>();

export async function cancelJob(id: string): Promise<Done> {
  if (queued.delete(id) || reply(id).acts?.cancel) return { done: true, id };
  return { done: false, sentence: `You may not cancel job ${id}.` };
}

export async function retryJob(id: string): Promise<Done> {
  if (!reply(id).acts?.retry) return { done: false, sentence: `You may not retry job ${id}.` };
  const again = String(1048 + queued.size);
  queued.add(again);
  return { done: true, id: again };
}
