// Builds, from labd: the latest builds of the lab's Builder (GET /api/builds).
// labd is played from web/test/fixtures/builds/ until the labd client (ticket
// 143) asks the real one.

import { answer, type Called, type FixtureState, fixtureState, fixtureViewer, type ViewerKind } from "@/lib/fixture-labd";
import type { Build } from "@/lib/shapes";
import builds from "@/test/fixtures/builds/builds.json";

// Who labd answers Builds and package sets: the routes' x-lab-viewers.
export const maintainers: readonly ViewerKind[] = ["maintainer", "admin"];

// How many builds the page lists, newest first, as labd's own page.
export const shownBuilds = 100;

export const allBuilds: Build[] = builds;

export async function load({
  viewer = fixtureViewer(),
  state = fixtureState(),
}: { viewer?: ViewerKind; state?: FixtureState } = {}): Promise<Called<Build[]>> {
  return answer(viewer, maintainers, () => (state === "empty" ? [] : allBuilds.slice(0, shownBuilds)), state);
}
