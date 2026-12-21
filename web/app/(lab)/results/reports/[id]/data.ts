import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { catalogueReport, reportView, type ReportView } from "@/lib/results/report";
import { fixture, played, playedActs, type Search } from "@/lib/results/played";
import type { ReportShown } from "@/lib/results/types";

export async function load(id: string, search: Search): Promise<ReportView | null> {
  const p = await played(search);
  if (!p) {
    const page = await read(`/results/reports/${encodeURIComponent(id)}`, (viewer, from) =>
      callLabd(viewer, "GET /api/results/reports/{id}", { params: { id } }, from));
    return page && catalogueReport(page);
  }
  if (playedActs.deleted.has(id)) return null;
  const shown = await fixture<ReportShown>("report", id);
  if (!shown) return null;
  const hidden = playedActs.hidden.get(id) ?? shown.hidden;
  if (hidden && p.viewer !== "maintainer") return null;
  return reportView({ ...shown, hidden });
}
