import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  Badge,
  LabLink,
  MacHandleView,
  None,
  PageHead,
  Quiet,
  ResultCounts,
  RunBadge,
  Scroll,
  Section,
  table,
  td,
  th,
} from "@/components/results/bits";
import { Exports } from "@/components/results/filter-bar";
import { ReportActions } from "@/components/results/report-actions";
import { listed } from "@/lib/results/report";
import type { ReportListed } from "@/lib/results/types";
import { load } from "./data";

export const metadata: Metadata = { title: "Reports · Omarchy Mac Lab" };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Every published report, newest first, that the address's filters pass;
// and, for a Maintainer, every report with how it arrived and their hide,
// show and delete.
export default async function ReportsPage({ searchParams }: PageProps<"/results/reports">) {
  const search = await searchParams;
  const data = await load(search);
  if (!data) notFound();
  const runs = listed(data.published);
  const filters = Object.entries(data.published.filters ?? {});
  const query = new URLSearchParams(filters).toString();
  const exports = ["reports.json", "reports.csv", "checks.csv"].map((name) => ({
    Name: name,
    Href: `/api/v1/${name}${query ? `?${query}` : ""}`,
  }));
  const without = (key: string) => {
    const q = new URLSearchParams(filters.filter(([k]) => k !== key)).toString();
    return q ? `/reports?${q}` : "/reports";
  };

  return (
    <>
      <PageHead title="Reports">
        Every run, newest first. Community runs show up right away; they colour the matrix once another machine agrees.
        Verified runs colour it on their own.
      </PageHead>

      {data.every ? <Every rows={data.every} /> : null}

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption" aria-live="polite">
        <span>
          <strong className="font-medium text-foreground">{plural(runs.length, "report")}</strong>
          {filters.length ? " match" : ""}
        </span>
        {filters.map(([key, value]) => (
          <LabLink
            key={key}
            href={without(key)}
            aria-label={`Remove the filter ${key} ${value}`}
            className="rounded-sm border border-rule-control px-1.5 text-ink-body"
          >
            {key} {value} <span aria-hidden="true">×</span>
          </LabLink>
        ))}
        {filters.length ? <LabLink href="/reports">clear</LabLink> : null}
        <Exports links={exports} />
      </p>

      <Section id="published" title={plural(runs.length, "report")}>
        {runs.length ? (
          <Scroll label="Reports">
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Uploaded</th>
                  <th className={th}>Mac</th>
                  <th className={th}>Stack / version</th>
                  <th className={th}>Build</th>
                  <th className={th}>Kernel</th>
                  <th className={th}>Results</th>
                  <th className={th}>Mac handle</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id} id={`report-${run.id}`}>
                    <td className={`${td} font-mono text-data whitespace-nowrap`}>{run.uploaded}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      <LabLink href={`/reports/${run.id}`}>{run.model}</LabLink>
                    </td>
                    <td className={td}>{run.label}</td>
                    <td className={td}>
                      {run.build ? (
                        <LabLink href={`/reports?build=${encodeURIComponent(run.buildWords || run.build)}`} className="font-mono text-id">
                          {run.build}
                        </LabLink>
                      ) : (
                        <Quiet>–</Quiet>
                      )}
                    </td>
                    <td className={td}>
                      <Quiet className="font-mono text-id">{run.kernel}</Quiet>
                    </td>
                    <td className={td}>
                      <ResultCounts counts={run.counts} />
                    </td>
                    <td className={td}>
                      <MacHandleView mac={run.mac} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <None>No reports{filters.length ? " match these filters" : ""} yet.</None>
        )}
      </Section>
    </>
  );
}

// Every report, Hidden ones too, as labd lists them to a Maintainer.
function Every({ rows }: { rows: ReportListed[] }) {
  return (
    <Section
      id="all-reports"
      title={`Every report, for Maintainers (${plural(rows.length, "report")})`}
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
                <tr key={r.id} id={`admin-report-${r.id}`} data-state={r.hidden ? "hidden" : "published"}>
                  <td className={`${td} font-mono text-data whitespace-nowrap`}>{r.uploaded}</td>
                  <td className={td}>
                    <LabLink href={`/reports/${r.id}`} className="font-mono text-id">
                      {r.id.slice(0, 8)}
                    </LabLink>
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{r.model}</td>
                  <td className={td}>
                    {r.label}
                    {r.build ? (
                      <>
                        {" "}
                        <LabLink href={`/reports?build=${encodeURIComponent(r.build)}`} className="font-mono text-id">
                          {r.build}
                        </LabLink>
                      </>
                    ) : null}
                  </td>
                  <td className={td}>
                    <RunBadge verified={r.verified} />
                  </td>
                  <td className={td}>
                    <MacHandleView mac={r.mac_handle} />
                  </td>
                  <td className={`${td} min-w-64 text-caption`}>
                    <Arrived arrived={r.arrived} />
                  </td>
                  <td className={td}>
                    <Badge state={r.hidden ? "hidden" : "published"}>{r.hidden ? "hidden" : "published"}</Badge>
                  </td>
                  <td className={td}>
                    <ReportActions id={r.id} hidden={r.hidden} />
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
function Arrived({ arrived }: { arrived: ReportListed["arrived"] }) {
  if (!arrived) return <>the Mac&apos;s own tool</>;
  return (
    <>
      the lab{arrived.asked ? "" : " by itself"}, from {arrived.mac ? `${arrived.mac}'s ` : ""}job{" "}
      <LabLink href={`/jobs/${arrived.job}`} className="font-mono text-id">
        {arrived.job}
      </LabLink>
      {arrived.queued ? ` queued by ${arrived.queued}` : ""}
      {arrived.asked ? `, asked by ${arrived.asked}` : ""}
    </>
  );
}
