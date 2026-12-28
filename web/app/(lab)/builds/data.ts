import { headers } from "next/headers";
import { fixturesOn, forPage as playedPage } from "@/lib/fixture-labd";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { answer, type Called, type FixtureState, fixtureState, fixtureViewer, held, type ViewerKind } from "@/lib/fixture-labd";
import type { Build } from "@/lib/shapes";

// Who labd answers Builds and package sets: the routes' x-lab-viewers.
export const maintainers: readonly ViewerKind[] = ["maintainer", "admin"];

// How many builds the page lists, newest first, as labd's own page.
export const shownBuilds = 100;

export const allBuilds = () => held<Build[]>("builds", "builds");

export async function load({
  viewer = fixtureViewer(),
  state = fixtureState(),
}: { viewer?: ViewerKind; state?: FixtureState } = {}): Promise<Called<Build[]>> {
  return answer(viewer, maintainers, async () => (state === "empty" ? [] : (await allBuilds()).slice(0, shownBuilds)), state);
}

export async function readPage(back: string) {
  if (fixturesOn()) {
    const viewer = fixtureViewer();
    return playedPage(await load({ viewer }), viewer, back);
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "GET /api/builds", { query: { limit: String(shownBuilds) } }, await headers());
  return forPage(called, viewer, back);
}
