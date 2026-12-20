import type { PerfAsk } from "@/lib/performance/ask";
import type { PerfConfigPage, PerfExport, PerfPage } from "@/lib/performance/types";
import { answers } from "@/test/fixtures/performance";

// The fixtures' answers by what they are asked: the Release (labd's default
// when none or one it does not know), the set and whether Volunteers' Macs
// show. Only bench-4 has figures in them; the other sets are as a lab that
// has measured nothing with them.

const sets = ["bench-4", "bench-3", "bench-2", "bench-1"];
const releases = ["6.18.4-aurora7", "6.18.3-aurora4", "6.18.2-aurora3", "6.18.1-aurora2"];
const defaultRelease = "6.18.3-aurora4";

function releaseOf(ask: PerfAsk) {
  return releases.includes(ask.release) ? ask.release : defaultRelease;
}

const tail = (volunteers: boolean) => (volunteers ? "" : ".no-volunteers");

function json<T>(name: string): T | null {
  const found = answers[name];
  return found === undefined ? null : (structuredClone(found) as T);
}

// pageOf is the overview's view model; null for a set labd does not know.
export function pageOf(ask: PerfAsk, empty: boolean): PerfPage | null {
  const set = ask.set || sets[0];
  if (!sets.includes(set)) return null;
  if (empty || set !== sets[0]) {
    const page = json<PerfPage>("page-empty")!;
    for (const o of page.Picker.Sets ?? []) o.Selected = o.Value === set;
    page.Picker.Volunteers = ask.volunteers;
    return page;
  }
  return json<PerfPage>(`page-${releaseOf(ask)}${tail(ask.volunteers)}`);
}

export function exportOf(release: string, volunteers: boolean): PerfExport {
  return json<PerfExport>(`export-${release}${tail(volunteers)}`)!;
}

// configOf is a Configuration's view model; null for one labd does not have.
export function configOf(board: string, cores: string, ask: PerfAsk): PerfConfigPage | null {
  if ((ask.set || sets[0]) !== sets[0]) return null;
  const page = json<PerfConfigPage>(`config-${board}-${cores}-${releaseOf(ask)}`);
  // With Volunteers' Macs hidden, a Configuration only they measured is not
  // there, as labd has it.
  if (!page || (page.VolunteerHeadline && !ask.volunteers)) return null;
  page.Picker.Volunteers = ask.volunteers;
  if (!ask.volunteers) page.DataHref += `${page.DataHref.includes("?") ? "&" : "?"}volunteers=false`;
  return page;
}
