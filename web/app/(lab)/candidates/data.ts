// Candidate sets, from labd (GET /api/candidates, ticket 174's): the sets
// published runs name, each with how it stands by its Verified runs and the
// lab's verdict on a Release with its packages, and every build a run was on.
// Anyone may see them. labd is played from web/test/fixtures/candidates/
// until the labd client (ticket 143) asks the real one.

import { answer, type Called, type FixtureState, fixtureState, fixtureViewer, viewers, type ViewerKind } from "@/lib/fixture-labd";
import type { CandidatesPage } from "@/lib/shapes";
import candidates from "@/test/fixtures/candidates/candidates.json";
import empty from "@/test/fixtures/candidates/candidates.empty.json";

export const anyone: readonly ViewerKind[] = viewers;

export async function load({
  viewer = fixtureViewer(),
  state = fixtureState(),
}: { viewer?: ViewerKind; state?: FixtureState } = {}): Promise<Called<CandidatesPage>> {
  return answer(viewer, anyone, () => (state === "empty" ? empty : candidates), state);
}
