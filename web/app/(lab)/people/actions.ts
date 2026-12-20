"use server";

import type { Reply } from "@/components/ask-twice";
import { fixtureViewer, forWrite, replyOf } from "@/lib/fixture-labd";
import { act, type PeopleAct } from "./data";

// A write of People, sent for the person who pressed it.
export async function peopleAct(action: PeopleAct, confirm: boolean, value: string): Promise<Reply> {
  const viewer = fixtureViewer();
  return replyOf(forWrite(await act(viewer, action, value, confirm), viewer, "/people"));
}
