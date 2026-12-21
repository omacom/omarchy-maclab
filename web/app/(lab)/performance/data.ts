import { headers } from "next/headers";
import { forPage, sentenceOf } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import { hasLabd } from "@/lib/labd/ahead";
import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState, fixturesOn } from "@/lib/fixtures";
import type { PerfAsk } from "@/lib/performance/ask";
import type { MacPerf, PerfExport, PerfPage } from "@/lib/performance/types";
import { exportOf, macsOf, pageOf } from "./fixtures";

export type PerformanceData = {
  // The page's view model (GET /api/performance, ticket 174).
  page: PerfPage;
  // Chart values with labd’s trend decisions, newest
  // first: the figures every chart draws.
  exports: PerfExport[];
  // Each Mac, for those labd shows them to; its refusal for anyone else.
  macs: Answer<MacPerf[]>;
};

// The Performance overview, for anyone.
export async function load(ask: PerfAsk): Promise<Answer<PerformanceData>> {
  if (fixturesOn()) {
    const state = await fixtureState();
    if (state === "error") return answerOf(503, () => null as never);
    const page = await pageOf(ask, state === "empty");
    if (!page) return answerOf(404, () => null as never);
    const exports = await Promise.all((page.Picker.Releases ?? []).map((r) => exportOf(r.Value, ask.volunteers)));
    const macs = await macsOf();
    return answerOf(200, () => ({ page, exports: exports.filter((e) => e !== null), macs }));
  }
  if (!hasLabd()) return { kind: "not-found" };
  const viewer = await currentViewer();
  const from = await headers();
  const query = { set: ask.set, release: ask.release, volunteers: String(ask.volunteers) };
  const called = await callLabd(viewer, "GET /api/performance", { query }, from);
  const shown = await forPage(called, viewer, "/performance");
  if ("sentence" in shown) return { kind: "error", sentence: shown.sentence };
  const page = shown.data;
  const perMac = await callLabd(viewer, "GET /api/perf/macs", { query: { set: query.set, volunteers: query.volunteers } }, from);
  if (!perMac.ok && perMac.refusal.kind === "session ended") await forPage(perMac, viewer, "/performance");
  const macs: Answer<MacPerf[]> = perMac.ok
    ? { kind: "ok", data: perMac.data }
    : answerOf(perMac.refusal.kind === "refused" ? perMac.refusal.status : 503, () => [], sentenceOf(perMac.refusal));
  return { kind: "ok", data: { page, exports: page.Charts ?? [], macs } };
}
