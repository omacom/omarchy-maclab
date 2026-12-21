"use server";

import type { Reply } from "@/components/ask-twice";
import { fixtureViewer, forWrite, replyOf } from "@/lib/fixture-labd";
import { fixturesOn } from "@/lib/fixtures";
import { sendPeople, act, type PeopleAct } from "./data";

// A write of People, sent for the person who pressed it.
export async function peopleAct(action: PeopleAct, confirm: boolean, value: string): Promise<Reply> {
  if (!fixturesOn()) {
    const data = await sendPeople(action, value, confirm);
    const reply = replyOf("refused" in data ? { ok: false, sentence: data.refused } : { ok: true, data });
    return action.kind === "forget" && reply.ok && "done" in reply ? { ...reply, replace: "/people" } : reply;
  }
  const viewer = fixtureViewer();
  return replyOf(forWrite(await act(viewer, action, value, confirm), viewer, "/people"));
}
