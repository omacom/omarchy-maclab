import { fixture, played, playedActs, type Search } from "@/lib/results/played";
import type { ReportShown } from "@/lib/results/types";

// One report as its page has it: GET /api/reports/{id}, on main's contract.
// labd answers a Hidden report to a Maintainer alone; to anyone else it is
// not found, as a report the lab never had (null here).
export async function load(id: string, search: Search): Promise<ReportShown | null> {
  const p = await played(search);
  if (!p || playedActs.deleted.has(id)) return null;
  const shown = await fixture<ReportShown>("report", id);
  if (!shown) return null;
  const hidden = playedActs.hidden.get(id) ?? shown.hidden;
  if (hidden && p.viewer !== "maintainer") return null;
  return { ...shown, hidden };
}
