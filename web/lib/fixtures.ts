import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Until the web calls labd (ticket 143), a page built before the shell reads
// what labd would answer from web/test/fixtures/<page>/<name>.json, and only
// where LAB_WEB_FIXTURES=1 says so: on a developer's machine and in the tests.
// Anywhere else such a page is not found, so that nobody is shown made-up
// Macs or people.

export const fixturesOn = () => process.env.LAB_WEB_FIXTURES === "1";

const reName = /^[a-z0-9][a-z0-9-]{0,40}$/;

// The fixture a page's address names with ?fixture=, else its first.
export function fixtureNamed(asked: string | string[] | undefined, first: string): string {
  const name = Array.isArray(asked) ? asked[0] : asked;
  return name && reName.test(name) ? name : first;
}

export async function readFixture<T>(page: string, name: string): Promise<T | undefined> {
  if (!fixturesOn() || !reName.test(page) || !reName.test(name)) return undefined;
  try {
    return JSON.parse(await readFile(join(process.cwd(), "test", "fixtures", page, `${name}.json`), "utf8")) as T;
  } catch {
    return undefined;
  }
}

// A page's data as labd gave it, or labd's refusal in its own words.
export type Loaded<T> = { data: T } | { failed: string };

// The pages that play a kind of viewer (Jobs, Performance) name it with
// LAB_WEB_FIXTURE_VIEWER (signed out when unset), and LAB_WEB_FIXTURE_STATE
// asks for an empty lab, labd not answering or a slow answer: read only with
// fixtures on, so without them nobody is played.

export const viewerKinds = ["signed-out", "no-role", "volunteer", "m-team", "maintainer", "admin"] as const;
export type ViewerKind = (typeof viewerKinds)[number];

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
// (names may hold a Release's dots, which readFixture does not take)
// each time, or undefined where there is none (labd's "not found") or
// fixtures are off.
export async function fixture<T>(page: string, name: string): Promise<T | undefined> {
  if (!fixturesOn() || !/^[\w-]+$/.test(page) || !/^[\w-][\w.-]*$/.test(name)) return undefined;
  const path = join(/* turbopackIgnore: true */ process.cwd(), "test", "fixtures", page, `${name}.json`);
  if (!read.has(path)) read.set(path, text(path));
  const got = await read.get(path);
  return got === undefined ? undefined : (JSON.parse(got) as T);
}
