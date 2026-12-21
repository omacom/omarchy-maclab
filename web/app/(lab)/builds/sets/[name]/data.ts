import { headers } from "next/headers";
import { fixturesOn, forPage as playedPage } from "@/lib/fixture-labd";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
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

export async function readPage(back: string, name: string) {
  if (fixturesOn()) {
    const viewer = fixtureViewer();
    return playedPage(await load({ viewer, name }), viewer, back);
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "GET /api/sets/{name}", { params: { name } }, await headers());
  return forPage(called, viewer, back);
}
