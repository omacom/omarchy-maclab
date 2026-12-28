"use server";

import { headers } from "next/headers";
import { fixturesOn } from "@/lib/fixture-labd";
import { forWrite as answer } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";

import type { Reply } from "@/components/ask-twice";
import { fixtureViewer, forWrite, replyOf } from "@/lib/fixture-labd";
import { promote, type Verdict, verdict } from "./data";

export async function recordVerdict(release: string, state: Verdict, confirm: boolean, note: string): Promise<Reply> {
  if (!fixturesOn()) {
    const viewer = await currentViewer();
    const called = await callLabd(viewer, "POST /api/installed/{release}/verdict", {
      params: { release }, body: { state, note, confirm },
    }, await headers());
    return replyOf(await answer(called, viewer, "/releases"));
  }
  const viewer = fixtureViewer();
  return replyOf(forWrite(await verdict(viewer, release, state, note, confirm), viewer, "/releases"));
}

export async function promoteMac(release: string, mac: string, job: string, confirm: boolean): Promise<Reply> {
  if (!fixturesOn()) {
    const viewer = await currentViewer();
    const called = await callLabd(viewer, "POST /api/installed/{release}/promote", {
      params: { release }, body: { device: mac, job, confirm },
    }, await headers());
    return replyOf(await answer(called, viewer, "/releases"));
  }
  const viewer = fixtureViewer();
  return replyOf(forWrite(await promote(viewer, release, mac, confirm), viewer, "/releases"));
}
