import { readFile } from "node:fs/promises";
import { join } from "node:path";

// In a fixture preview the Results pages read labd's answers
// from web/test/fixtures only when LAB_WEB_FIXTURES=1.
// Who asks, and how, is played from the address: ?as= names the viewer and
// ?fixture= a state (empty, error). Neither is read without fixtures.

export type Viewer = "signed-out" | "m-team" | "maintainer";
export type Played = { viewer: Viewer; state: "" | "empty" | "error" };
export type Search = Record<string, string | string[] | undefined>;

export const fixturesOn = () => process.env.LAB_WEB_FIXTURES === "1";

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

// played is how this request is played, or undefined when the page reads
// no fixtures. A state of error throws, as a labd that failed would.
export async function played(search: Search): Promise<Played | undefined> {
  if (!fixturesOn()) return undefined;
  const as = one(search.as);
  const viewer: Viewer = as === "maintainer" || as === "m-team" ? as : "signed-out";
  const fixture = one(search.fixture);
  const state = fixture === "empty" || fixture === "error" ? fixture : "";
  if (state === "error") throw new Error("labd did not answer.");
  return { viewer, state };
}

const root = () => join(process.cwd(), "test", "fixtures");

// fixture is one answer, or undefined where there is none: labd's "not found".
export async function fixture<T>(page: string, name: string): Promise<T | undefined> {
  if (!/^[\w-]+$/.test(page) || !/^[\w.-]+$/.test(name) || name.startsWith(".")) return undefined;
  try {
    return JSON.parse(await readFile(join(root(), page, `${name}.json`), "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

// What a played Maintainer has done to the fixtures since the server
// started, so that a page shows it on its refetch as it would after labd
// changed it: a report hidden, shown or deleted, a Compare published.
// The proxy checks visibility in the same process as the page actions.
const newActs = () => ({
  hidden: new Map<string, boolean>(),
  deleted: new Set<string>(),
  published: new Set<string>(),
});
const preview = globalThis as typeof globalThis & { labFixtureResults?: ReturnType<typeof newActs> };
export const playedActs = (preview.labFixtureResults ??= newActs());

export type Acted = { asked: string } | { done: true } | { refused: string };

export const deleteSentence = "Delete this report and its evidence for good";

// A Maintainer's action on a report, as labd answers it: hide and show at
// once, delete only once it is confirmed, the first time answered with the
// sentence to confirm.
export function playReportAct(id: string, act: "hide" | "show" | "delete", confirm: boolean): Acted {
  if (playedActs.deleted.has(id)) return { refused: "No report has that id." };
  if (act === "delete") {
    if (!confirm) return { asked: deleteSentence };
    playedActs.deleted.add(id);
  } else {
    playedActs.hidden.set(id, act === "hide");
  }
  return { done: true };
}
