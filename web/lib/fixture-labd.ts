// labd, played from the fixtures in web/test/fixtures, until the web's labd
// client (ticket 143) asks the real one. A page's data.ts asks this for what
// labd would answer its viewer, and nothing else in the web reads fixtures:
// when the client lands, each data.ts calls it here instead, and this goes.
//
// Fixtures are read only when LAB_WEB_FIXTURES=1, as the tests and
// `LAB_WEB_FIXTURES=1 pnpm dev` set it, and at run time, never imported: a
// build of the web carries none. Without it every page that reads them is
// "not found", and nobody is played. With it, who is played and how is set
// when the web starts, for trying the pages by hand:
//   LAB_WEB_FIXTURE_VIEWER  signed-out (when unset), no-role, volunteer, m-team, maintainer or admin
//   LAB_WEB_FIXTURE_STATE   empty (labd has nothing to list), unreachable (labd does not answer),
//                           refusing (labd refuses every write, in its own words) or slow
// The gate and the reader keep web/lib/results/played.ts's contract (pull
// request 213), so that the two become one.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { notFound, redirect } from "next/navigation";
import type { Reply } from "@/components/ask-twice";
import type { MeAnswer } from "@/lib/shapes";

export const fixturesOn = () => process.env.LAB_WEB_FIXTURES === "1";

const root = () => join(process.cwd(), "test", "fixtures");

// fixture is one answer, or undefined where there is none: labd's "not found".
export async function fixture<T>(page: string, name: string): Promise<T | undefined> {
  if (!fixturesOn()) return undefined;
  if (!/^[\w-]+$/.test(page) || !/^[\w.-]+$/.test(name) || name.startsWith(".")) return undefined;
  try {
    return JSON.parse(await readFile(join(root(), page, `${name}.json`), "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

// An answer the fixtures must hold.
export async function held<T>(page: string, name: string): Promise<T> {
  const found = await fixture<T>(page, name);
  if (found === undefined) throw new Error(`no fixture ${page}/${name}`);
  return found;
}

export const viewers = ["signed-out", "no-role", "volunteer", "m-team", "maintainer", "admin"] as const;
export type ViewerKind = (typeof viewers)[number];

// The contract's names for each kind of viewer (x-lab-viewers).
export const contractName: Record<ViewerKind, string> = {
  "signed-out": "Signed out",
  "no-role": "Signed in, no role",
  volunteer: "External volunteer",
  "m-team": "M team member",
  maintainer: "Maintainer",
  admin: "Admin",
};

// Who the viewer is to the lab (GET /api/me), which labd answers anyone.
export const me = (viewer: ViewerKind) => held<MeAnswer>("me", viewer);

export type Refused = { ok: false; status: number; sentence: string };
export type Called<T> = { ok: true; data: T } | Refused;

export const unreachable = "labd is not answering: try again in a moment.";

// Who the fixtures are played for: nobody without them, so whatever asks is
// "not found".
export function fixtureViewer(): ViewerKind {
  if (!fixturesOn()) notFound();
  const named = process.env.LAB_WEB_FIXTURE_VIEWER as ViewerKind | undefined;
  return named && viewers.includes(named) ? named : "signed-out";
}

export type FixtureState = "" | "empty" | "unreachable" | "refusing" | "slow";

export function fixtureState(): FixtureState {
  const named = fixturesOn() ? (process.env.LAB_WEB_FIXTURE_STATE ?? "") : "";
  return (["empty", "unreachable", "refusing", "slow"] as const).find((s) => s === named) ?? "";
}

// labd's answer to a viewer for a route that admits the kinds in reach (the
// route's x-lab-viewers): what the fixture holds, or the refusal labd gives a
// viewer it does not admit: 401 to the signed-out, 404 to anyone else, as a
// page labd hides.
export async function answer<T>(
  viewer: ViewerKind,
  reach: readonly ViewerKind[],
  data: () => T | Promise<T>,
  state: FixtureState = fixtureState(),
): Promise<Called<T>> {
  if (!fixturesOn()) return { ok: false, status: 404, sentence: "Not found." };
  if (state === "slow") await new Promise((resolve) => setTimeout(resolve, 30_000));
  if (state === "unreachable") return { ok: false, status: 503, sentence: unreachable };
  if (!reach.includes(viewer)) {
    return viewer === "signed-out"
      ? { ok: false, status: 401, sentence: "Sign in first." }
      : { ok: false, status: 404, sentence: "Not found." };
  }
  return { ok: true, data: await data() };
}

// labd's answer to a write: the sentence it asks to confirm when it asks
// twice and was not told to go ahead, else done; in the refusing state, the
// refusal it gives that write.
export async function written(
  viewer: ViewerKind,
  reach: readonly ViewerKind[],
  { asks, confirm, refusal }: { asks?: string; confirm: boolean; refusal?: Refused },
  state: FixtureState = fixtureState(),
): Promise<Called<{ confirm: string } | { done: true }>> {
  return answer(viewer, reach, () => null, state === "refusing" ? "" : state).then((called) => {
    if (!called.ok) return called;
    if (state === "refusing" && refusal) return refusal;
    return asks && !confirm ? { ok: true, data: { confirm: asks } } : { ok: true, data: { done: true } };
  });
}

// Where a signed-out viewer goes, coming back here after.
export const signInPage = (back: string) => `/sign-in?back=${encodeURIComponent(back)}`;

// For a page: labd's data, or the sentence the page shows in its place. A
// refusal that leads elsewhere goes there: the sign-in page for a viewer
// signed out, "not found" for a person labd does not show the page.
export function forPage<T>(called: Called<T>, viewer: ViewerKind, back: string): { data: T } | { sentence: string } {
  if (called.ok) return { data: called.data };
  if (called.status === 401 || called.status === 403) {
    if (viewer === "signed-out") redirect(signInPage(back));
    notFound();
  }
  if (called.status === 404) notFound();
  return { sentence: called.sentence };
}

// What a write tells the page that sent it: labd's answer, or why it was not
// done, in labd's own words.
export type Answered<T = { confirm: string } | { done: true }> = { ok: true; data: T } | { ok: false; sentence: string };

export function forWrite<T>(called: Called<T>, viewer: ViewerKind, back: string): Answered<T> {
  if (called.ok) return called;
  if ((called.status === 401 || called.status === 403) && viewer === "signed-out") redirect(signInPage(back));
  return { ok: false, sentence: called.sentence };
}

// A write's answer as the button that sent it reads it.
export function replyOf(answered: Answered<{ confirm: string; warnings?: string[] | null } | object>): Reply {
  if (!answered.ok) return answered;
  const data = answered.data;
  return "confirm" in data && typeof data.confirm === "string"
    ? { ok: true, confirm: data.confirm, warnings: "warnings" in data ? (data.warnings ?? null) : null }
    : { ok: true, done: true };
}

// A route that reads fixtures is "not found" without them, before anything
// of it is sent: its layout asks this, outside the page's loading state, so
// the answer's status is 404.
export function playedOnly() {
  if (!fixturesOn()) notFound();
}
