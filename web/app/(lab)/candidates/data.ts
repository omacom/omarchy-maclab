import { headers } from "next/headers";
import { fixturesOn, forPage as playedPage } from "@/lib/fixture-labd";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { answer, type Called, type FixtureState, fixtureState, fixtureViewer, held, viewers, type ViewerKind } from "@/lib/fixture-labd";
import type { CandidatesPage } from "@/lib/shapes";

export const anyone: readonly ViewerKind[] = viewers;

export async function load({
  viewer = fixtureViewer(),
  state = fixtureState(),
}: { viewer?: ViewerKind; state?: FixtureState } = {}): Promise<Called<CandidatesPage>> {
  return answer(viewer, anyone, () => held<CandidatesPage>("candidates", state === "empty" ? "candidates.empty" : "candidates"), state);
}

export async function readPage(back: string) {
  if (fixturesOn()) {
    const viewer = fixtureViewer();
    return playedPage(await load({ viewer }), viewer, back);
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "GET /api/candidates", {}, await headers());
  return forPage(called, viewer, back);
}
