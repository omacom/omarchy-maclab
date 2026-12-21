import { callLabd } from "@/lib/labd/client";
import type { Schemas } from "@/lib/labd/contract";
import { filters as selected, read } from "@/lib/results/read";
import { listed as playedRuns } from "@/lib/results/report";
import { fixture, played, playedActs, type Search } from "@/lib/results/played";
import type { ReportListed, ReportsExport } from "@/lib/results/types";

const runKeys = ["build", "set", "release", "kernel", "stack", "model", "gen", "chip", "soc", "runs", "tool", "from", "to", "confirmed"];

export async function load(search: Search): Promise<Schemas["ReportsPage"] | null> {
  const p = await played(search);
  if (!p) return read("/results/reports", (viewer, from) =>
    callLabd(viewer, "GET /api/results/reports", { query: selected(search, runKeys) }, from));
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
  const rows = p.state === "empty" ? [] : ((await fixture<ReportListed[]>("reports", "listed")) ?? []);
  let every: ReportListed[] | null = null;
  if (p.viewer === "maintainer") {
    every = rows
      .filter((r) => !playedActs.deleted.has(r.id))
      .map((r) => ({ ...r, hidden: playedActs.hidden.get(r.id) ?? r.hidden }));
  }
  const entries = Object.entries(filters);
  const query = new URLSearchParams(entries).toString();
  const Reports = playedRuns(published).map((run) => ({
    PublicID: run.id, Uploaded: run.uploaded, Model: run.model, Label: run.label, Href: `/reports/${run.id}`,
    Kernel: run.kernel, BuildID: run.build, Build: playedBuild(run.build, run.buildWords),
    Counts: run.counts, Mac: run.mac, Verified: rows.find((r) => r.id === run.id)?.verified ?? false,
  }));
  const Count = plural(Reports.length);
  return {
    Reports, Count, Any: !!query,
    Bar: {
      Action: "/reports", Hidden: null, Selects: null, Dates: null, HasCheck: false, Confirmed: false,
      Count: Reports.length, CountWords: Count, Verb: query ? "match" : "", NoneMatches: !Reports.length,
      Chips: entries.map(([Key, value]) => {
        const rest = new URLSearchParams(entries);
        rest.delete(Key);
        return { Key, Words: `${Key} ${value}`, Href: rest.size ? `/reports?${rest}` : "/reports" };
      }),
      Clear: query ? "/reports" : "",
      Exports: ["reports.json", "reports.csv", "checks.csv"].map((Name) => ({ Name, Href: `/api/v1/${Name}${query ? "?" + query : ""}` })),
    },
    Every: every ? {
      Count: plural(every.length),
      Rows: every.map((r) => ({
        PublicID: r.id, Uploaded: r.uploaded, Model: r.model, Label: r.label, Href: `/reports/${r.id}`,
        Kernel: "", BuildID: "", Build: playedBuild(r.build, ""), Counts: { Pass: 0, Fail: 0, Gap: 0, Skip: 0 },
        Verified: r.verified, Mac: r.mac_handle, Short: r.id.slice(0, 8), Hidden: r.hidden,
        Arrived: { Job: r.arrived?.job ?? "", JobHref: r.arrived ? `/jobs/${r.arrived.job}` : "",
          Mac: r.arrived?.mac ?? "", Asked: r.arrived?.asked ?? "", Queued: r.arrived?.queued ?? "" },
      })),
    } : undefined,
  };
}

const plural = (n: number) => `${n} report${n === 1 ? "" : "s"}`;

function playedBuild(Label: string, Words: string): Schemas["BuildView"] | null {
  return Label ? { Label, Words, Href: Words ? `/reports?build=${encodeURIComponent(Words)}` : "",
    MatchedSet: "", SetHref: "", SetPage: "", Runtime: "", Release: "", Extras: null } : null;
}
