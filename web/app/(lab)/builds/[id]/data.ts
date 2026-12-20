// One build, from labd: the build (GET /api/builds/{id}), the end of its log
// and more of it as it is written (GET /api/builds/{id}/log?offset=&wait=),
// and its cancel (POST /api/builds/{id}/cancel), which asks twice. labd is
// played from web/test/fixtures/builds/ until the labd client (ticket 143)
// asks the real one.

import { cancelSentence, open } from "@/components/builds/words";
import {
  answer,
  type Called,
  type FixtureState,
  fixtureState,
  fixtureViewer,
  held,
  type ViewerKind,
  written,
} from "@/lib/fixture-labd";
import type { Build } from "@/lib/shapes";
import { allBuilds, maintainers } from "../data";

// How many lines of its log the page starts with, as labd's own page.
export const logShown = 40;

export type BuildPage = { build: Build; log: string[]; offset: number };

const logOf = async (id: string) => (await held<Record<string, string>>("builds", "logs"))[id] ?? "";
const bytes = (s: string) => new TextEncoder().encode(s).length;

export function tail(log: string, n = logShown): string[] {
  const lines = log.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.slice(-n);
}

export async function load({
  viewer = fixtureViewer(),
  id,
  state = fixtureState(),
}: {
  viewer?: ViewerKind;
  id: string;
  state?: FixtureState;
}): Promise<Called<BuildPage>> {
  const found = await answer(viewer, maintainers, async () => (await allBuilds()).find((b) => b.id === id), state);
  if (!found.ok) return found;
  if (!found.data) return { ok: false, status: 404, sentence: `no build ${id}` };
  const log = await logOf(id);
  return { ok: true, data: { build: found.data, log: tail(log), offset: bytes(log) } };
}

// More of the log: what it holds from offset on, where it now ends, and the
// build's state (labd's X-Log-Offset and X-Build-State).
export type MoreLog = { text: string; offset: number; state: string };

export async function moreLog(viewer: ViewerKind, id: string, offset: number): Promise<Called<MoreLog>> {
  const found = await answer(viewer, maintainers, async () => (await allBuilds()).find((b) => b.id === id));
  if (!found.ok) return found;
  if (!found.data) return { ok: false, status: 404, sentence: `no build ${id}` };
  const all = new TextEncoder().encode(await logOf(id));
  return {
    ok: true,
    data: { text: new TextDecoder().decode(all.slice(offset)), offset: all.length, state: found.data.state },
  };
}

// The request a cancel sends labd.
export const cancelWrite = (id: string, confirm: boolean) => ({
  route: "POST /api/builds/{id}/cancel",
  target: `/api/builds/${encodeURIComponent(id)}/cancel`,
  body: { confirm },
});

export async function cancel(viewer: ViewerKind, id: string, confirm: boolean, state: FixtureState = fixtureState()) {
  const found = await answer(viewer, maintainers, async () => (await allBuilds()).find((b) => b.id === id), state === "refusing" ? "" : state);
  if (!found.ok) return found;
  const build = found.data;
  if (!build) return { ok: false as const, status: 404, sentence: `no build ${id}` };
  return written(
    viewer,
    maintainers,
    {
      asks: open(build.state) ? cancelSentence(id) : undefined,
      confirm: cancelWrite(id, confirm).body.confirm,
      refusal: { ok: false, status: 404, sentence: `no build ${id}` },
    },
    state,
  );
}
