"use server";

import { type Acted, fixturesOn, playReportAct, playedActs } from "@/lib/results/played";

// The writes of the Results pages. Each asks labd, which decides whether the
// viewer may: POST /api/reports/{id}/hide, show and delete (delete asks
// twice: without confirm labd answers the sentence to confirm), and POST
// /api/compares/{id}/publish. Until the labd client (#143) lands, with its
// one check of every write's origin, they are played against the fixtures.

const notYet: Acted = { refused: "The lab's web does not reach labd yet." };

export async function actOnReport(id: string, act: "hide" | "show" | "delete", confirm: boolean): Promise<Acted> {
  if (!fixturesOn()) return notYet;
  if (act !== "hide" && act !== "show" && act !== "delete") return { refused: "No such action." };
  return playReportAct(String(id), act, Boolean(confirm));
}

export async function publishCompare(id: string): Promise<Acted> {
  if (!fixturesOn()) return notYet;
  playedActs.published.add(String(id));
  return { done: true };
}
