import { fixture, fixtureViewer } from "@/lib/fixtures";
import { type Answer, answerOf } from "@/lib/answer";
import type { PerfAsk } from "@/lib/performance/ask";
import type { MacPerf, PerfConfigPage, PerfExport, PerfPage } from "@/lib/performance/types";

// The fixtures' answers by what they are asked: the Release (labd's default
// when none or one it does not know), the set and whether Volunteers' Macs
// show. Only bench-4 has figures in them; the other sets are as a lab that
// has measured nothing with them. Read at run time, and only with fixtures
// on (lib/fixtures.ts): without them there is no answer.

const sets = ["bench-4", "bench-3", "bench-2", "bench-1"];
const releases = ["6.18.4-aurora7", "6.18.3-aurora4", "6.18.2-aurora3", "6.18.1-aurora2"];
const defaultRelease = "6.18.3-aurora4";

function releaseOf(ask: PerfAsk) {
  return releases.includes(ask.release) ? ask.release : defaultRelease;
}

const tail = (volunteers: boolean) => (volunteers ? "" : ".no-volunteers");

async function json<T>(name: string): Promise<T | null> {
  return (await fixture<T>("performance", name)) ?? null;
}

// pageOf is the overview's view model; null for a set labd does not know.
export async function pageOf(ask: PerfAsk, empty: boolean): Promise<PerfPage | null> {
  const set = ask.set || sets[0];
  if (!sets.includes(set)) return null;
  if (empty || set !== sets[0]) {
    const page = await json<PerfPage>("page-empty");
    if (!page) return null;
    for (const o of page.Picker.Sets ?? []) o.Selected = o.Value === set;
    page.Picker.Volunteers = ask.volunteers;
    return page;
  }
  return json<PerfPage>(`page-${releaseOf(ask)}${tail(ask.volunteers)}`);
}

export async function exportOf(release: string, volunteers: boolean): Promise<PerfExport | null> {
  return json<PerfExport>(`export-${release}${tail(volunteers)}`);
}

// macsOf is each Mac against macOS, as labd answers the viewer played.
export async function macsOf(): Promise<Answer<MacPerf[]>> {
  const viewer = fixtureViewer();
  const answers = await json<{ macs: Record<string, number> }>("answers");
  const macs = await json<{ macs: MacPerf[] }>("macs");
  return answerOf(viewer && answers && macs ? answers.macs[viewer] : 404, () => macs!.macs);
}

// configOf is a Configuration's view model; null for one labd does not have.
export async function configOf(board: string, cores: string, ask: PerfAsk): Promise<PerfConfigPage | null> {
  if ((ask.set || sets[0]) !== sets[0]) return null;
  const page = await json<PerfConfigPage>(`config-${board}-${cores}-${releaseOf(ask)}`);
  // With Volunteers' Macs hidden, a Configuration only they measured is not
  // there, as labd has it.
  if (!page || (page.VolunteerHeadline && !ask.volunteers)) return null;
  page.Picker.Volunteers = ask.volunteers;
  if (!ask.volunteers) page.DataHref += `${page.DataHref.includes("?") ? "&" : "?"}volunteers=false`;
  return page;
}
