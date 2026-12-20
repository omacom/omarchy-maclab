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
