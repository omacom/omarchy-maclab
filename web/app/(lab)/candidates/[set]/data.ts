// One candidate set, from labd (GET /api/candidates/{set}, ticket 174's): how
// it stands, what its Verified runs found per model and feature, and every run
// on it. labd is played from web/test/fixtures/candidates/ until the labd
// client (ticket 143) asks the real one.

import { answer, type Called, type FixtureState, fixtureState, fixtureViewer, type ViewerKind } from "@/lib/fixture-labd";
import type { CandidatePage } from "@/lib/shapes";
import rc3 from "@/test/fixtures/candidates/candidate-aurora-7.2-rc3.json";
import rc1 from "@/test/fixtures/candidates/candidate-aurora-7.3-rc1.json";
import mesa from "@/test/fixtures/candidates/candidate-mesa-25.3-test.json";
import { anyone } from "../data";

const sets: Record<string, CandidatePage> = { "aurora-7.2-rc3": rc3, "aurora-7.3-rc1": rc1, "mesa-25.3-test": mesa };

export async function load({
  viewer = fixtureViewer(),
  set,
  state = fixtureState(),
}: {
  viewer?: ViewerKind;
  set: string;
  state?: FixtureState;
}): Promise<Called<CandidatePage>> {
  const found = await answer(viewer, anyone, () => sets[set], state);
  if (!found.ok) return found;
  return found.data ? { ok: true, data: found.data } : { ok: false, status: 404, sentence: "Not found." };
}
