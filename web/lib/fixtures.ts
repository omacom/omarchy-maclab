import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Until the web's labd client (ticket 143) and its sign-in (ticket 144) land,
// a page reads labd's answers from web/test/fixtures/, as labd would answer
// one kind of viewer: only when LAB_WEB_FIXTURES=1, as the tests and
// `LAB_WEB_FIXTURES=1 pnpm dev` set it. Without it no viewer is played and
// every page that reads fixtures is "not found", so a build of the web shows
// nothing made up. The fixtures are read at run time, so no build carries
// them.
//
// With fixtures on, LAB_WEB_FIXTURE_VIEWER names the kind of viewer (signed
// out when unset), and LAB_WEB_FIXTURE_STATE asks for an empty lab, labd not
// answering or a slow answer. Each route's data.ts is the one place that
// reads them.

export const viewerKinds = ["signed-out", "no-role", "volunteer", "m-team", "maintainer", "admin"] as const;
export type ViewerKind = (typeof viewerKinds)[number];

export const fixturesOn = () => process.env.LAB_WEB_FIXTURES === "1";

// fixtureViewer is the viewer played, or undefined when no fixtures are read.
export function fixtureViewer(): ViewerKind | undefined {
  if (!fixturesOn()) return undefined;
  const v = process.env.LAB_WEB_FIXTURE_VIEWER ?? "";
  return (viewerKinds as readonly string[]).includes(v) ? (v as ViewerKind) : "signed-out";
}

export type FixtureState = "" | "empty" | "error" | "slow";

export async function fixtureState(): Promise<FixtureState> {
  if (!fixturesOn()) return "";
  const s = process.env.LAB_WEB_FIXTURE_STATE ?? "";
  if (s === "slow") await new Promise((done) => setTimeout(done, 5000));
  return s === "empty" || s === "error" || s === "slow" ? s : "";
}

// Each fixture's text, read once: undefined where there is none.
const read = new Map<string, Promise<string | undefined>>();

async function text(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

// fixture is one answer, web/test/fixtures/<page>/<name>.json, a fresh copy
// each time, or undefined where there is none (labd's "not found") or
// fixtures are off.
export async function fixture<T>(page: string, name: string): Promise<T | undefined> {
  if (!fixturesOn() || !/^[\w-]+$/.test(page) || !/^[\w-][\w.-]*$/.test(name)) return undefined;
  const path = join(/* turbopackIgnore: true */ process.cwd(), "test", "fixtures", page, `${name}.json`);
  if (!read.has(path)) read.set(path, text(path));
  const got = await read.get(path);
  return got === undefined ? undefined : (JSON.parse(got) as T);
}
