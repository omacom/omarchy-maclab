import { headers } from "next/headers";
import { fixturesOn, forPage as playedPage } from "@/lib/fixture-labd";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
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

export async function readPage(back: string) {
  if (fixturesOn()) {
    const viewer = fixtureViewer();
    return playedPage(await load({ viewer }), viewer, back);
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "GET /api/sets", {}, await headers());
  return forPage(called, viewer, back);
}
