"use server";

import { headers } from "next/headers";
import { forWrite } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { type Acted, fixturesOn, playReportAct, playedActs } from "@/lib/results/played";

export async function actOnReport(id: string, act: "hide" | "show" | "delete", confirm: boolean): Promise<Acted> {
  if (act !== "hide" && act !== "show" && act !== "delete") return { refused: "No such action." };
  if (fixturesOn()) return playReportAct(String(id), act, Boolean(confirm));
  const viewer = await currentViewer();
  const from = await headers();
  const params = { id };
  const called = act === "delete"
    ? await callLabd(viewer, "POST /api/reports/{id}/delete", { params, body: { confirm: confirm === true } }, from)
    : await callLabd(viewer, `POST /api/reports/{id}/${act}`, { params }, from);
  const answer = await forWrite(called, viewer, "/results/reports");
  if (!answer.ok) return { refused: answer.sentence };
  return "confirm" in answer.data ? { asked: answer.data.confirm } : { done: true };
}

export async function publishCompare(id: string): Promise<Acted> {
  if (fixturesOn()) {
    playedActs.published.add(String(id));
    return { done: true };
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "POST /api/compares/{id}/publish", { params: { id } }, await headers());
  const answer = await forWrite(called, viewer, `/results/compares/${encodeURIComponent(id)}`);
  return answer.ok ? { done: true } : { refused: answer.sentence };
}
