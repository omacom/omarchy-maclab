import { fixture, fixturesOn } from "@/lib/results/played";

// Until the web calls labd (ticket 143), a page that shows labd's answers
// reads them from web/test/fixtures/<page>/<name>.json, at run time and only
// when LAB_WEB_FIXTURES=1, as lib/results/played.ts does for Results. Without
// it such a page is "not found": a build of the web carries no fixture and
// shows nobody's made-up data.
export { fixturesOn };

// One fixture, or undefined: fixtures off, a name no fixture may have, or none.
export async function readFixture(page: string, name: string): Promise<unknown> {
  return fixturesOn() ? fixture<unknown>(page, name) : undefined;
}
