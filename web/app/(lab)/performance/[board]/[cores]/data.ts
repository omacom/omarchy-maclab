import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState } from "@/lib/fixtures";
import type { PerfAsk } from "@/lib/performance/ask";
import type { PerfConfigPage, PerfExport } from "@/lib/performance/types";
import { configOf, exportOf } from "../../fixtures";

export type ConfigurationData = {
  // The page's view model (GET /api/performance/{board}/{cores}, ticket 174).
  page: PerfConfigPage;
  // GET /api/v1/performance.json for each Release of the picker, newest
  // first.
  exports: PerfExport[];
};

// One Configuration, for anyone. Read from the fixtures until the web's
// labd client (ticket 143) asks labd.
export async function load(board: string, cores: string, ask: PerfAsk): Promise<Answer<ConfigurationData>> {
  if ((await fixtureState()) === "error") return answerOf(503, () => null as never);
  const page = await configOf(board, cores, ask);
  if (!page) return answerOf(404, () => null as never);
  const exports = await Promise.all((page.Picker.Releases ?? []).map((r) => exportOf(r.Value, ask.volunteers)));
  return answerOf(200, () => ({ page, exports: exports.filter((e) => e !== null) }));
}
