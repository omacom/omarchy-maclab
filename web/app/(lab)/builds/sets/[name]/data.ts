// One package set, from labd (GET /api/sets/{name}). labd is played from
// web/test/fixtures/builds/ until the labd client (ticket 143) asks the real one.

import { answer, type Called, type FixtureState, fixtureState, fixtureViewer, type ViewerKind } from "@/lib/fixture-labd";
import type { PackageSet } from "@/lib/shapes";
import { maintainers } from "../../data";
import { allSets } from "../data";

export async function load({
  viewer = fixtureViewer(),
  name,
  state = fixtureState(),
}: {
  viewer?: ViewerKind;
  name: string;
  state?: FixtureState;
}): Promise<Called<PackageSet>> {
  const found = await answer(viewer, maintainers, async () => (await allSets()).find((s) => s.name === name), state);
  if (!found.ok) return found;
  return found.data ? { ok: true, data: found.data } : { ok: false, status: 404, sentence: `no package set ${name}` };
}
