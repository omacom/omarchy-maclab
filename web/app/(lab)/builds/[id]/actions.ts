"use server";

import { headers } from "next/headers";
import { fixturesOn } from "@/lib/fixture-labd";
import { forWrite as answer } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";

import { readLog } from "./log";
import type { Reply } from "@/components/ask-twice";
import { fixtureViewer, forWrite, replyOf } from "@/lib/fixture-labd";
import { cancel, type MoreLog, moreLog } from "./data";

export async function cancelBuild(id: string, confirm: boolean): Promise<Reply> {
  if (!fixturesOn()) {
    const viewer = await currentViewer();
    const called = await callLabd(viewer, "POST /api/builds/{id}/cancel", { params: { id }, body: { confirm } }, await headers());
    return replyOf(await answer(called, viewer, "/builds"));
  }
  const viewer = fixtureViewer();
  return replyOf(forWrite(await cancel(viewer, id, confirm), viewer, `/builds/${id}`));
}

export type LogReply = ({ ok: true } & MoreLog) | { ok: false; sentence: string };

// More of a build's log, for the page that follows it.
export async function followLog(id: string, offset: number): Promise<LogReply> {
  if (!fixturesOn()) {
    const viewer = await currentViewer();
    const log = await answer(await readLog(viewer, id, offset), viewer, "/builds");
    return log.ok ? { ok: true, ...log.data } : log;
  }
  const viewer = fixtureViewer();
  const answered = forWrite(await moreLog(viewer, id, offset), viewer, `/builds/${id}`);
  return answered.ok ? { ok: true, ...answered.data } : answered;
}
