import { callLabd } from "@/lib/labd/client";
import { connected, pageData, reading } from "@/lib/fleet/read";
import { type Answer, answerOf } from "@/lib/answer";
import { withBase } from "@/lib/base-path";
import { fixturesOn, fixtureState } from "@/lib/fixtures";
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

export async function load(
  name: string,
  { journal = false, logs = "journal", tab = journal ? "live" : "overview" }: { journal?: boolean; logs?: string; tab?: string } = {},
): Promise<Answer<MacPage>> {
  if (fixturesOn()) {
    return playedMac(name, journal);
  }
  if (!connected()) return { kind: "not-found" };
  const back = "/macs/" + encodeURIComponent(name) + "?tab=" + tab;
  const { viewer, from } = await reading(back);
  const got = await pageData(await callLabd(viewer, "GET /api/macs/{name}", { params: { name }, query: { tab, logs } }, from), viewer, back);
  if (got.kind !== "ok") return got;
  const page = got.data;
  return { kind: "ok", data: { page, acts: page.Mac.acts, screen: screenSrc(page.Live?.Screen ?? "") } };
}

async function playedMac(name: string, journal: boolean): Promise<Answer<MacPage>> {
  if ((await fixtureState()) === "error") return answerOf(503, () => null as never);
  const p = await played();
  if (!p) return { kind: "not-found" };
  const got = await macPageOf(p, name);
  if (!got.data) return answerOf(got.status, () => null as never);
  const { page, acts } = got.data;
  const text = journal && page.Live ? await journalOf(p, name) : undefined;
  return answerOf(200, () => ({ page, acts, screen: screenSrc(page.Live?.Screen ?? ""), journal: text }));
}
