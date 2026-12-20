"use server";

import type { Reply } from "@/components/ask-twice";
import { fixtureViewer, forWrite, replyOf } from "@/lib/fixture-labd";
import { cancel, type MoreLog, moreLog } from "./data";

export async function cancelBuild(id: string, confirm: boolean): Promise<Reply> {
  const viewer = fixtureViewer();
  return replyOf(forWrite(await cancel(viewer, id, confirm), viewer, `/builds/${id}`));
}

export type LogReply = ({ ok: true } & MoreLog) | { ok: false; sentence: string };

// More of a build's log, for the page that follows it.
export async function followLog(id: string, offset: number): Promise<LogReply> {
  const viewer = fixtureViewer();
  const answered = forWrite(await moreLog(viewer, id, offset), viewer, `/builds/${id}`);
  return answered.ok ? { ok: true, ...answered.data } : answered;
}
