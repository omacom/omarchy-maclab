// One candidate set, from labd (GET /api/candidates/{set}, ticket 174's): how
// it stands, what its Verified runs found per model and feature, and every run
// on it. labd is played from web/test/fixtures/candidates/ until the labd
// client (ticket 143) asks the real one.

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
