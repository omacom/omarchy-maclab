// Package sets, from labd (GET /api/sets), newest first. labd is played from
// web/test/fixtures/builds/ until the labd client (ticket 143) asks the real one.

import { answer, type Called, type FixtureState, fixtureState, fixtureViewer, held, type ViewerKind } from "@/lib/fixture-labd";
import type { PackageSet } from "@/lib/shapes";
import { maintainers } from "../data";

export const allSets = () => held<PackageSet[]>("builds", "sets");

export async function load({
  viewer = fixtureViewer(),
  state = fixtureState(),
}: { viewer?: ViewerKind; state?: FixtureState } = {}): Promise<Called<PackageSet[]>> {
  return answer(viewer, maintainers, async () => (state === "empty" ? [] : await allSets()), state);
}
