import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState, fixtureViewer } from "@/lib/fixtures";
import type { PerfAsk } from "@/lib/performance/ask";
import type { MacPerf, PerfExport, PerfPage } from "@/lib/performance/types";
import answers from "@/test/fixtures/performance/answers.json";
import macs from "@/test/fixtures/performance/macs.json";
import { exportOf, pageOf } from "./fixtures";

export type PerformanceData = {
  // The page's view model (GET /api/performance, ticket 174).
  page: PerfPage;
  // GET /api/v1/performance.json for each Release of the picker, newest
  // first: the figures every chart draws.
  exports: PerfExport[];
  // Each Mac, for those labd shows them to; its refusal for anyone else.
  macs: Answer<MacPerf[]>;
};

// The Performance overview, for anyone. Read from the fixtures until the
// web's labd client (ticket 143) asks labd.
export async function load(ask: PerfAsk): Promise<Answer<PerformanceData>> {
  const state = await fixtureState();
  if (state === "error") return answerOf(503, () => null as never);
  const page = pageOf(ask, state === "empty");
  if (!page) return answerOf(404, () => null as never);
  const exports = (page.Picker.Releases ?? []).map((r) => exportOf(r.Value, ask.volunteers));
  return answerOf(200, () => ({
    page,
    exports,
    macs: answerOf(answers.macs[fixtureViewer()], () => macs.macs as MacPerf[]),
  }));
}
