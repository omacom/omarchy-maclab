import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHead, Section, table, td } from "@/components/results/bits";
import { load } from "./data";

export const metadata: Metadata = { title: "Data · Omarchy Mac Lab" };

// The exports, each served by labd at its own address: plain links, which
// the tunnel sends to labd whichever build of the web the page came from.
const exports = [
  ["reports.json", "/api/v1/reports.json", "every report exactly as uploaded, with its link and upload time"],
  ["reports.csv", "/api/v1/reports.csv", "one row per report: Mac, stack, versions and pass/fail/skip counts"],
  ["checks.csv", "/api/v1/checks.csv", "one row per check result, with its outcome, feature, layer, expected states and any benchmark score"],
  ["matrix.json", "/api/v1/matrix.json", "the compatibility matrix, with each cell's agreement per machine"],
  ["benchmarks.json", "/api/v1/benchmarks.json", "benchmark scores per Mac model and stack/version: median, range, machines and runs"],
];

export default async function DataPage({ searchParams }: PageProps<"/results/data">) {
  const page = await load(await searchParams);
  if (!page) notFound();
  const link = (name: string, href: string) => (
    <a href={href} className="font-mono text-id text-link underline underline-offset-2 hover:text-link-hover">
      {name}
    </a>
  );
  return (
    <>
      <PageHead title="Data" />
      <Section
        id="downloads"
        title="Downloads"
        description="Hidden and deleted reports are never included."
      >
        <p className="text-article">
          Everything published here is{" "}
          <a href={page.LicenseURL} className="text-link underline underline-offset-2 hover:text-link-hover">
            CC0
          </a>
          : use it for anything.
        </p>
        <table className={table}>
          <tbody>
            {exports.map(([name, href, what]) => (
              <tr key={name}>
                <td className={`${td} whitespace-nowrap`}>{link(name, href)}</td>
                <td className={td}>{what}</td>
              </tr>
            ))}
            <tr>
              <td className={`${td} whitespace-nowrap`}>{link("performance.json", "/api/v1/performance.json")}</td>
              <td className={td}>
                Omarchy against macOS on the same Macs, per Configuration: one Benchmark set (<code className="font-mono text-id">?set=</code>) and
                Release (<code className="font-mono text-id">?release=</code>, a kernel version), the macOS build, the Macs paired,
                coverage, and per benchmark the median values and the ratio;{" "}
                <code className="font-mono text-id">?volunteers=false</code> leaves Volunteers&apos; Macs out
              </td>
            </tr>
            <tr>
              <td className={`${td} whitespace-nowrap`}>{link("aurora.json", "/api/v1/aurora.json")}</td>
              <td className={td}>
                the Aurora feature-support table per chip generation, from Verified runs, with each cell&apos;s runs and the
                catalogue&apos;s expected states
              </td>
            </tr>
          </tbody>
        </table>
        <p className="text-caption text-muted-foreground">
          In the exports &quot;tester&quot; means Verified, as in <code className="font-mono text-id">tester_machines</code>: the old names are
          kept so that what reads the exports keeps working.
        </p>
      </Section>
      <Section id="api" title="API">
        <p className="text-article">
          <code className="font-mono text-id">POST /api/v1/reports</code> takes a report in{" "}
          <a
            href={`https://github.com/omacom/omarchy-maclab/blob/main/schema/report-v${page.Schema}.schema.json`}
            className="text-link underline underline-offset-2 hover:text-link-hover"
          >
            report schema v{page.Schema}
          </a>{" "}
          and answers with its link and deletion link. Reports in older schemas and unknown check ids are refused with an
          upgrade message; uploads are limited to {page.UploadsPerHour} an hour per network.
        </p>
      </Section>
    </>
  );
}
