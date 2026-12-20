import { type Answer, answerOf } from "@/lib/answer";
import { withBase } from "@/lib/base-path";
import { fixtureState } from "@/lib/fixtures";
import { journalOf, macPageOf, played } from "@/lib/fleet/played";
import type { MacActs, MacPageData } from "@/lib/fleet/types";

export type MacPage = {
  page: MacPageData;
  acts: MacActs;
  // The Mac's screen as the browser fetches it, "" when none is kept.
  screen: string;
  // The Mac's journal now, for who may watch it.
  journal?: string;
};

// screenSrc is where the browser fetches a kept screen: labd's address for
// it (LiveData.Screen, /api/devices/{name}/screens/{file} under labd's own
// base path) through the web's relay (ticket 143), or as the fixtures give
// it, already drawn.
export function screenSrc(screen: string): string {
  if (!screen || screen.startsWith("data:image/")) return screen;
  const at = screen.indexOf("/api/devices/");
  return at < 0 ? "" : withBase(`/relay${screen.slice(at)}`);
}

// load is a Mac's page as labd answers the viewer (GET /api/macs/{name}),
// with what else they may do there, which no route answers yet, and with
// journal its journal (GET /api/devices/{name}/logs?source=journal). Read
// from the fixtures until the web's labd client (ticket 143) answers.
export async function load(name: string, { journal = false } = {}): Promise<Answer<MacPage>> {
  if ((await fixtureState()) === "error") return answerOf(503, () => null as never);
  const p = await played();
  if (!p) return { kind: "not-found" };
  const got = await macPageOf(p, name);
  if (!got.data) return answerOf(got.status, () => null as never);
  const { page, acts } = got.data;
  const text = journal && page.Live ? await journalOf(p, name) : undefined;
  return answerOf(200, () => ({ page, acts, screen: screenSrc(page.Live?.Screen ?? ""), journal: text }));
}
