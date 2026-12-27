import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { chipWords } from "@/components/chip-head";
import { LiveRefresh } from "@/components/live-refresh";
import { ChangeTable } from "@/components/performance/change-table";
import { Families } from "@/components/performance/families";
import { Gaps } from "@/components/performance/gaps";
import { MacsChart } from "@/components/performance/macs-chart";
import { OverallChart } from "@/components/performance/overall-chart";
import { PerfLegend } from "@/components/performance/parts";
import { PerfPickers } from "@/components/performance/pickers";
import { NotAnswered, SignInFirst } from "@/components/refused";
import { byChip } from "@/lib/chips";
import { askQuery, readAsk } from "@/lib/performance/ask";
import { changeOn } from "@/lib/performance/shape";
import { Ask } from "@/components/ask-twice";
import { rerun } from "./actions";
import { load } from "./data";

export const metadata: Metadata = { title: "Performance · Omarchy Mac Lab" };

// Performance: Omarchy against macOS on the same Macs, by Configuration, for
// anyone; and each Mac, for those labd shows them to.
export default async function PerformancePage({ searchParams }: PageProps<"/performance">) {
  const ask = readAsk(await searchParams);
  const answer = await load(ask);
  if (answer.kind === "not-found") notFound();
  if (answer.kind === "sign-in") return <SignInFirst />;
  if (answer.kind === "error") {
    return (
      <main className="mx-auto grid max-w-7xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
        <LiveRefresh kinds={["job"]} />
        <h1 className="text-page-title">Performance</h1>
        <NotAnswered sentence={answer.sentence} />
      </main>
    );
  }
  const { page, exports, macs } = answer.data;
  const release = page.Release;
  const current = exports.find((e) => e.release?.kernel === release?.kernel) ?? null;
  const change = release ? changeOn(exports, release.kernel) : null;
  const releases = exports.map((e) => e.release?.kernel ?? "").toReversed();
  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <LiveRefresh kinds={["job"]} />
      <div className="grid gap-2">
        <h1 className="text-page-title">Performance</h1>
        <p className="max-w-(--prose-width) text-ink-secondary">
          Omarchy against macOS on the same Mac, for every Configuration. Each figure is a percent of the macOS version
          its row names: the median over the Configuration&apos;s Macs, each paired with its own macOS result
          {release ? (
            <>
              , on <span className="font-mono">{release.kernel}</span> ({release.verdict})
            </>
          ) : null}
          .
        </p>
      </div>
      <PerfPickers
        key={`${ask.set}|${release?.kernel}|${ask.volunteers}`}
        picker={page.Picker}
        path="/performance"
      />
      {release ? (
        <>
          <div className="grid gap-4 lg:grid-cols-(--performance-top)">
            <OverallChart exports={exports} />
            <ChangeTable release={release.kernel} before={change?.before ?? null} rows={change?.rows ?? []} query={askQuery({ ...ask, metric: "" })} />
          </div>
          <div className={macs.kind === "ok" ? "grid gap-4 lg:grid-cols-(--performance-bottom)" : "grid gap-4"}>
            <Gaps
              title="Biggest gaps across the lab"
              gaps={page.Gaps ?? []}
              more={page.MoreGaps}
              empty={`No row is beyond its tolerance under macOS on ${release.kernel}.`}
            />
            {macs.kind === "error" && <NotAnswered sentence={macs.sentence} />}
            {macs.kind === "ok" ? <MacsChart macs={macs.data} releases={releases} volunteers={ask.volunteers} /> : null}
          </div>
          {macs.kind === "ok" && (
            <div className="grid gap-3">
              {byChip(macs.data.filter((m) => m.release === release.kernel && m.rerun), (m) => m.chip ?? "").map(([chip, group]) => (
                <div key={chip} className="flex flex-wrap items-center gap-2">
                  <span className="w-20 text-ui font-medium">{chipWords(chip)}</span>
                  {group.map((m) => (
                    <Ask key={m.name} label={`Rerun Performance on ${m.name}`} send={rerun.bind(null, m.name, m.rerun!)} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="lab-panel grid gap-1">
          <p className="text-panel font-medium">No Release has been measured yet</p>
          <p className="text-ink-secondary">
            A Release shows here once it is frozen and a Performance run of it has ended.
          </p>
        </div>
      )}
      <PerfLegend />
      <Families families={page.Families ?? []} categories={page.Categories ?? []} current={current} />
      <p className="text-caption text-muted-foreground">
        The tick on each bar is macOS, 100%. Power is macOS&apos;s draw over Omarchy&apos;s, so higher is better there
        too. A Configuration&apos;s figure is its Lab-owned and Counted Macs&apos;; where it has only Volunteers&apos;
        Macs, theirs, marked. A row that fell back, has no build or no driver, no comparable sensor or was not run is
        kept out of every mean and listed on its Configuration&apos;s page.{" "}
        <a href={`/relay${page.DataHref}`} className="text-link underline underline-offset-2 hover:text-link-hover">
          performance.json
        </a>{" "}
        (CC0).
      </p>
    </main>
  );
}
