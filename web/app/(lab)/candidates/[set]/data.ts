import { headers } from "next/headers";
import { fixturesOn, forPage as playedPage } from "@/lib/fixture-labd";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { answer, type Called, type FixtureState, fixture, fixtureState, fixtureViewer, type ViewerKind } from "@/lib/fixture-labd";
import type { CandidatePage } from "@/lib/shapes";
import { anyone } from "../data";

export async function load({
  viewer = fixtureViewer(),
  set,
  state = fixtureState(),
}: {
  viewer?: ViewerKind;
  set: string;
  state?: FixtureState;
}): Promise<Called<CandidatePage>> {
  const found = await answer(viewer, anyone, () => fixture<CandidatePage>("candidates", `candidate-${set}`), state);
  if (!found.ok) return found;
  return found.data ? { ok: true, data: found.data } : { ok: false, status: 404, sentence: "Not found." };
}

export async function readPage(back: string, set: string) {
  if (fixturesOn()) {
    const viewer = fixtureViewer();
    return playedPage(await load({ viewer, set }), viewer, back);
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "GET /api/candidates/{set}", { params: { set } }, await headers());
  return forPage(called, viewer, back);
}
