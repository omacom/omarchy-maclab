import { headers } from "next/headers";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { hasLabd } from "@/lib/labd/ahead";
import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState, fixturesOn } from "@/lib/fixtures";
import type { PerfAsk } from "@/lib/performance/ask";
import type { PerfConfigPage, PerfExport } from "@/lib/performance/types";
import { configOf, exportOf } from "../../fixtures";

export type ConfigurationData = {
  // The page's view model (GET /api/performance/{board}/{cores}, ticket 174).
  page: PerfConfigPage;
  // Chart values with labd’s trend decisions, newest
  // first.
  exports: PerfExport[];
};

// One Configuration, for anyone. Read from the fixtures until the web's
// labd client (ticket 143) asks labd.
export async function load(board: string, cores: string, ask: PerfAsk): Promise<Answer<ConfigurationData>> {
  if (fixturesOn()) {
    if ((await fixtureState()) === "error") return answerOf(503, () => null as never);
    const page = await configOf(board, cores, ask);
    if (!page) return answerOf(404, () => null as never);
    const exports = await Promise.all((page.Picker.Releases ?? []).map((r) => exportOf(r.Value, ask.volunteers)));
    return answerOf(200, () => ({ page, exports: exports.filter((e) => e !== null) }));
  }
  if (!hasLabd()) return { kind: "not-found" };
  const viewer = await currentViewer();
  const from = await headers();
  const query = { set: ask.set, release: ask.release, volunteers: String(ask.volunteers), older: ask.older ? "1" : undefined };
  const called = await callLabd(viewer, "GET /api/performance/{board}/{cores}", { params: { board, cores }, query }, from);
  const shown = await forPage(called, viewer, "/performance");
  if ("sentence" in shown) return { kind: "error", sentence: shown.sentence };
  return { kind: "ok", data: { page: shown.data, exports: shown.data.Charts ?? [] } };
}
