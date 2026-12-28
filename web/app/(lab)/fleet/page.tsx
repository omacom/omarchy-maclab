import { totals } from "@/lib/fleet/activity";
import { FleetViews } from "@/components/fleet/views";
import { FleetGlobe } from "@/components/fleet/globe/fleet-globe";
import { globeData, globePeople } from "@/lib/fleet/globe-data";
import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { LatencyChart, TimelineChart } from "@/components/fleet/charts";
import { Updated } from "@/components/fleet/elapsed";
import { FleetFilters } from "@/components/fleet/filters";
import { FleetTable, fleetChip } from "@/components/fleet/fleet-table";
import { Inspector } from "@/components/fleet/inspector";
import { LiveRefresh } from "@/components/live-refresh";
import { LoadFailed } from "@/components/load-failed";
import { NotAnswered, SignInFirst } from "@/components/refused";
import { type Listed, narrow, query, readView, stateChoices } from "@/lib/fleet/list";
import { MyMacsView } from "@/components/my-macs/my-macs";
import { fixtureNamed } from "@/lib/fixtures";
import { acceptTerms, myMacAct, pressDone, setUpMacOS } from "../my-macs/actions";
import { load as loadMine } from "../my-macs/data";
import { type FleetMac, inspect, load } from "./data";

export const metadata: Metadata = { title: "Fleet · Omarchy Mac Lab" };

const listed = (m: FleetMac): Listed => ({
  name: m.row.name,
  state: m.row.state,
  stateClass: m.row.state_class,
  chip: fleetChip(m),
  kernel: m.kernel,
  holder: m.row.holder,
  mine: m.row.mine,
  lent: m.row.lent,
});

// Fleet: every Mac labd shows the viewer, its state, who holds its Lease
// until when and what it runs; a Mac's job in the side panel; and for those
// labd shows them to, boot latency and the fleet timeline.
export default async function FleetPage({ searchParams }: PageProps<"/fleet">) {
  const params = await searchParams;
  const view = readView(params);
  const answer = await load(!!view.projection, view.history);
  if (answer.kind === "not-found") notFound();
  if (answer.kind === "sign-in") return <SignInFirst />;
  const data = answer.kind === "ok" ? answer.data : null;
  const all = data?.macs ?? [];
  const team = data?.team ?? all.some((m) => !m.card);
  if (team && view.show === "mine") {
    const mine = await loadMine(fixtureNamed(params.fixture, "volunteer"));
    if (!mine) notFound();
    return (
      <main className="mx-auto grid max-w-5xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
        <LiveRefresh kinds={["device", "job"]} />
        <Link className="text-link underline" href="/fleet">Back to Fleet</Link>
        {"failed" in mine ? <LoadFailed title="My Macs" said={mine.failed} /> : (
          <MyMacsView data={mine.data} actions={{ act: myMacAct, setUpMacOS, done: pressDone, acceptTerms }} />
        )}
      </main>
    );
  }
  const shown = narrow(all, listed, view);
  const chips = Object.fromEntries(all.map((m) => [m.row.name, fleetChip(m)]));
  const globe = team && !!view.projection;
  const selected = !globe && all.find((m) => m.row.name === view.mac);
  const inspected = selected ? await inspect(selected.row.name, selected.job?.id) : null;

  const map = globe ? await Promise.all([globeData(shown), globePeople(data?.people)]) : null;
  return (
    <main className={`mx-auto grid px-(--shell-gutter) pt-(--page-top) pb-16 ${globe ? "max-w-[112rem] gap-4" : "max-w-7xl gap-6"}`}>
      <LiveRefresh kinds={["device", "job"]} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-page-title">Fleet</h1>
          <span className="text-ink-secondary" aria-live="polite">
            {shown.length === all.length ? `${all.length} ${all.length === 1 ? "Mac" : "Macs"}` : `${shown.length} of ${all.length} Macs`}
          </span>
          {team && data ? <FleetViews view={view} /> : null}
        </div>
        {data && all.length > 0 ? <FleetFilters key={query(view)} view={view} states={stateChoices(all.map(listed))} leased={team} /> : null}
      </div>

      {globe ? null : data?.enroll ? (
        <details className="text-caption">
          <summary className="cursor-pointer text-link">Enroll a Mac</summary>
          <p>
            For a Lab-owned Mac, run <code className="font-mono">lab enroll &lt;name&gt;</code>, then run the Join command it prints on the Mac
            within the hour.
          </p>
        </details>
      ) : data?.lend ? (
        <Link href="/lend" className="text-link underline">
          Lend a Mac
        </Link>
      ) : null}
      {answer.kind === "error" ? <NotAnswered sentence={answer.sentence} /> : null}

      {data?.needsHands.length ? (
        <div role="note" aria-label="Macs waiting for a person" className="lab-panel grid gap-1 [--panel-bg:var(--panel-warning)]">
          {data.needsHands.map((h) => (
            <p key={h.name} className="text-ink-body">
              <Link href={`/macs/${encodeURIComponent(h.name)}`} className="font-mono text-id text-link underline hover:text-link-hover">
                {h.name}
              </Link>{" "}
              needs hands: {h.why}
            </p>
          ))}
        </div>
      ) : null}

      {data ? (
        !map && all.length === 0 ? (
          <p className="text-muted-foreground">{data.empty}</p>
        ) : map ? (
          <FleetGlobe stats={totals(all.map((m) => m.row))} observed={data.charts?.timeline.to ?? data.at} view={view} macs={map[0]} people={map[1]} myPin={data.myPin} filtered={!!view.state || !!view.show} />
        ) : (
          <div className={inspected ? "grid gap-6 lg:grid-cols-(--fleet-grid)" : "grid gap-6"}>
            <div className="grid min-w-0 content-start gap-3">
              {shown.length ? (
                <FleetTable macs={shown} view={view} at={data.at} />
              ) : (
                <p className="text-muted-foreground">No Mac fits these filters.</p>
              )}
              <div className="text-caption text-muted-foreground">
                <Updated key={data.at} at={data.at} />
              </div>
            </div>
            {inspected ? <Inspector key={inspected.name} inspected={inspected} close={`/fleet${query({ ...view, mac: "" })}`} /> : null}
          </div>
        )
      ) : null}

      {!globe && data?.charts ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <LatencyChart latency={data.charts.latency} chips={chips} />
          <TimelineChart timeline={data.charts.timeline} chips={chips} />
        </div>
      ) : null}
    </main>
  );
}
