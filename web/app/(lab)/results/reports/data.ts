import { fixture, played, playedActs, type Search } from "@/lib/results/played";
import type { ReportListed, ReportsExport } from "@/lib/results/types";

export type ReportsData = {
  // Every published report the address's filters pass: GET
  // /api/v1/reports.json, on main's contract.
  published: ReportsExport;
  // Every report, Hidden ones too, with how each arrived: GET /api/reports,
  // on main's contract. labd answers it to a Maintainer alone; null for
  // anyone else.
  every: ReportListed[] | null;
};

const runKeys = ["build", "set", "release", "kernel", "stack", "model", "gen", "chip", "soc", "runs", "tool", "from", "to", "confirmed"];

export async function load(search: Search): Promise<ReportsData | null> {
  const p = await played(search);
  if (!p) return null;
  const published = await fixture<ReportsExport>("reports", p.state === "empty" ? "export-empty" : "export");
  if (!published) return null;
  // labd filters the export by the address: played here for a Mac and a stack.
  const filters: Record<string, string> = {};
  for (const key of runKeys) {
    const value = search[key];
    if (typeof value === "string" && value) filters[key] = value;
  }
  published.filters = filters;
  published.reports = published.reports.filter(
    (r) =>
      !playedActs.deleted.has(r.id) &&
      !playedActs.hidden.get(r.id) &&
      (!filters.model || r.report.machine?.board === filters.model) &&
      (!filters.stack || r.report.system?.stack === filters.stack),
  );
  let every: ReportListed[] | null = null;
  if (p.viewer === "maintainer") {
    const listed = p.state === "empty" ? [] : ((await fixture<ReportListed[]>("reports", "listed")) ?? []);
    every = listed
      .filter((r) => !playedActs.deleted.has(r.id))
      .map((r) => ({ ...r, hidden: playedActs.hidden.get(r.id) ?? r.hidden }));
  }
  return { published, every };
}
