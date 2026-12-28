import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  Badge,
  BuildSummary,
  LabLink,
  MacHandleView,
  None,
  PageHead,
  Quiet,
  RunBadge,
  Scroll,
  Section,
  table,
  td,
  th,
} from "@/components/results/bits";
import { FilterBar } from "@/components/results/filter-bar";
import { ReportActions } from "@/components/results/report-actions";
import { RunList } from "@/components/results/run-list";
import type { Schemas } from "@/lib/labd/contract";
import { load } from "./data";

export const metadata: Metadata = { title: "Reports · Omarchy Mac Lab" };

// Every published report, newest first, that the address's filters pass;
// and, for a Maintainer, every report with how it arrived and their hide,
// show and delete.
export default async function ReportsPage({ searchParams }: PageProps<"/results/reports">) {
  const search = await searchParams;
  const data = await load(search);
  if (!data) notFound();
  const runs = data.Reports ?? [];
  return (
    <>
      <PageHead title="Reports">
        Every run, newest first. Community runs show up right away; they colour the matrix once another machine agrees.
        Verified runs colour it on their own.
      </PageHead>

      {data.Every ? <Every count={data.Every.Count} rows={data.Every.Rows ?? []} /> : null}
      <FilterBar bar={data.Bar} />
      <Section id="published" title={data.Count}>
        {runs.length ? <RunList runs={runs} label="Reports" /> : (
          <None>No reports{data.Any ? " match these filters" : ""} yet.</None>
        )}
      </Section>
    </>
  );
}

// Every report, Hidden ones too, as labd lists them to a Maintainer.
function Every({ count, rows }: { count: string; rows: Schemas["MaintainerRow"][] }) {
  return (
    <Section
      id="all-reports"
      title={`Every report, for Maintainers (${count})`}
      description={
        <>
          Hidden reports too, and how each report arrived. Hide takes a report off every public page and export; Delete
          removes it and its evidence for good. Compares are on <LabLink href="/compares">their own list</LabLink>.
        </>
      }
    >
      {rows.length ? (
        <Scroll label="Every report">
          <table className={table}>
            <thead>
              <tr>
                <th className={th}>Uploaded</th>
                <th className={th}>Report</th>
                <th className={th}>Mac</th>
                <th className={th}>Stack / version</th>
                <th className={th}>Run</th>
                <th className={th}>Mac handle</th>
                <th className={th}>Arrived by</th>
                <th className={th}>State</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.PublicID} id={`admin-report-${r.PublicID}`} data-state={r.Hidden ? "hidden" : "published"}>
                  <td className={`${td} font-mono text-data whitespace-nowrap`}>{r.Uploaded}</td>
                  <td className={td}>
                    <LabLink href={r.Href} className="font-mono text-id">
                      {r.Short}
                    </LabLink>
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{r.Model}</td>
                  <td className={td}>
                    {r.Label}
                    {r.Build?.Href ? <BuildSummary build={r.Build} /> : <Quiet>{r.Build?.Label}</Quiet>}
                  </td>
                  <td className={td}>
                    <RunBadge verified={r.Verified} />
                  </td>
                  <td className={td}>
                    <MacHandleView mac={r.Mac} />
                  </td>
                  <td className={`${td} min-w-64 text-caption`}>
                    <Arrived arrived={r.Arrived} />
                  </td>
                  <td className={td}>
                    <Badge state={r.Hidden ? "hidden" : "published"}>{r.Hidden ? "hidden" : "published"}</Badge>
                  </td>
                  <td className={td}>
                    <ReportActions id={r.PublicID} hidden={r.Hidden} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      ) : (
        <None>No reports yet.</None>
      )}
    </Section>
  );
}

// How a report arrived: by its Mac's own tool, or by the lab from a job's
// run, with who asked for it to be published.
function Arrived({ arrived }: { arrived: Schemas["ArrivedView"] }) {
  if (!arrived.Job) return <>the Mac&apos;s own tool</>;
  return (
    <>
      the lab{arrived.Asked ? "" : " by itself"}, from {arrived.Mac ? `${arrived.Mac}'s ` : ""}job{" "}
      <LabLink href={arrived.JobHref} className="font-mono text-id">
        {arrived.Job}
      </LabLink>
      {arrived.Queued ? ` queued by ${arrived.Queued}` : ""}
      {arrived.Asked ? `, asked by ${arrived.Asked}` : ""}
    </>
  );
}
