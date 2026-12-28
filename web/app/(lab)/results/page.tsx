import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { None, PageHead, Section } from "@/components/results/bits";
import { FilterBar } from "@/components/results/filter-bar";
import { Heatmap, type MatrixLook } from "@/components/results/heatmap";
import { Legend } from "@/components/results/square";
import { webHref } from "@/lib/results/href";
import { cn } from "@/lib/utils";
import { load } from "./data";

export const metadata: Metadata = { title: "Compatibility matrix · Omarchy Mac Lab" };

// The compatibility matrix, as a heatmap or as a table: grouped by model and
// stack with each model's builds under it, by release, or by build.
export default async function MatrixPage({ searchParams }: PageProps<"/results">) {
  const search = await searchParams;
  const page = await load(search);
  if (!page) notFound();
  const look: MatrixLook = search.view === "table" ? "table" : "heatmap";
  const lookHref = (to: MatrixLook) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(search)) if (typeof v === "string" && k !== "view") q.set(k, v);
    if (to === "table") q.set("view", "table");
    const s = q.toString();
    return s ? `/results?${s}` : "/results";
  };
  // labd's grouping links know nothing of the web's look; they keep it.
  const withLook = (href: string) => (look === "table" ? `${href}${href.includes("?") ? "&" : "?"}view=table` : href);
  const segment = (current: boolean) =>
    cn(
      "inline-flex h-8 items-center px-3 text-ui",
      current ? "bg-surface-selected font-medium text-foreground" : "text-ink-secondary hover:bg-accent",
    );

  return (
    <>
      <PageHead title="Compatibility matrix">
        {page.ByModel
          ? "Each model and stack combines each machine’s latest check results, ordered by upload time. Skipped checks keep their earlier results. Summaries can include several kernels; a cell's details name them and the latest test date, and each model's builds hold the full history."
          : "Every model and stack, by the version or build its reports ran on."}
      </PageHead>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Group by" className="flex items-center gap-2">
          <span className="text-caption text-ink-secondary">Group by</span>
          <span className="inline-flex overflow-hidden rounded-md border border-rule-control">
            {(page.Views ?? []).map((v) => (
              <Link key={v.Value} href={withLook(webHref(v.Href))} aria-current={v.Current ? "page" : undefined} className={segment(v.Current)}>
                {v.Label}
              </Link>
            ))}
          </span>
        </nav>
        <nav aria-label="Show as" className="inline-flex overflow-hidden rounded-md border border-rule-control">
          <Link href={lookHref("heatmap")} aria-current={look === "heatmap" ? "page" : undefined} className={segment(look === "heatmap")}>
            Heatmap
          </Link>
          <Link href={lookHref("table")} aria-current={look === "table" ? "page" : undefined} className={segment(look === "table")}>
            Table
          </Link>
        </nav>
      </div>

      <FilterBar bar={page.Bar} keep={look === "table" ? { view: "table" } : {}} />

      <Section id="matrix" title={page.Card} className="grid-cols-1 [--panel-bg:var(--panel-results)] [&>[data-slot=card-header]]:max-w-prose [&>[data-slot=card-header]]:[contain:inline-size]">
        {page.Empty ? (
          <None>No reports{page.Any ? " match these filters" : ""} yet.</None>
        ) : (
          <Heatmap matrix={page.Matrix} look={look} />
        )}
        <div className="max-w-prose [contain:inline-size] [overflow-wrap:anywhere]">
          <Legend legend={page.Legend} />
        </div>
      </Section>
    </>
  );
}
