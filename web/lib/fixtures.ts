import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Until the web calls labd (ticket 143), a page that shows labd's answers
// reads them from web/test/fixtures/<page>/<name>.json, at run time and only
// when LAB_WEB_FIXTURES=1, as the tests and `LAB_WEB_FIXTURES=1 pnpm dev` set
// it. Without it such a page is "not found": a build of the web carries no
// fixture and shows nobody's made-up data.
export const fixturesOn = () => process.env.LAB_WEB_FIXTURES === "1";

// One fixture, or undefined: fixtures off, a name no fixture may have, or none.
export async function readFixture(page: string, name: string): Promise<unknown> {
  if (!fixturesOn() || !/^[\w-]+$/.test(page) || !/^[\w-]+$/.test(name)) return undefined;
  try {
    return JSON.parse(await readFile(join(process.cwd(), "test", "fixtures", page, `${name}.json`), "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}
