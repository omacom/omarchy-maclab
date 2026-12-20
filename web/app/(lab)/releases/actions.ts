"use server";

import type { Reply } from "@/components/ask-twice";
import { fixtureViewer, forWrite, replyOf } from "@/lib/fixture-labd";
import { promote, type Verdict, verdict } from "./data";

export async function recordVerdict(release: string, state: Verdict, confirm: boolean, note: string): Promise<Reply> {
  const viewer = fixtureViewer();
  return replyOf(forWrite(await verdict(viewer, release, state, note, confirm), viewer, "/releases"));
}

export async function promoteMac(release: string, mac: string, confirm: boolean): Promise<Reply> {
  const viewer = fixtureViewer();
  return replyOf(forWrite(await promote(viewer, release, mac, confirm), viewer, "/releases"));
}
