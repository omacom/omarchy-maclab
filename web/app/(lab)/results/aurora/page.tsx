import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge, LabLink, Layer, PageHead, Quiet, Scroll, Section, table, td, th } from "@/components/results/bits";
import { Exports } from "@/components/results/filter-bar";
import { stateWords } from "@/lib/results/states";
import type { AuroraCell } from "@/lib/results/types";
import { load } from "./data";

export const metadata: Metadata = { title: "Aurora feature support · Omarchy Mac Lab" };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
// How many Verified machines found each result: "2 works, 1 partial".
const tallies = (cell: AuroraCell) =>
  Object.entries(cell.tester_machines)
    .map(([state, n]) => `${n} ${stateWords[state] ?? state}`)
    .join(", ");
// A report's link, as the export gives it, at the web's own address.
const reportPath = (url: string) => {
  const m = /\/reports\/([\w-]+)$/.exec(url);
  return m ? `/reports/${m[1]}` : undefined;
};
const expected = (e: { status: string; version?: string } | null) => (e ? `${e.status} ${e.version ?? ""}`.trim() : "–");

// What the Aurora kernel supports on each chip generation, from Verified
// runs on it, next to what the feature catalogue expects: aurora.json.
export default async function AuroraPage({ searchParams }: PageProps<"/results/aurora">) {
  const page = await load(await searchParams);
  if (!page) notFound();
  return (
    <>
      <PageHead title="Aurora feature support">
        What the Aurora kernel supports on each Apple Silicon chip generation, from Verified runs on it, next to what the
        feature catalogue expects.
      </PageHead>

      {page.chips.length === 0 ? (
        <Section id="none" title="No Verified runs yet">
          <p className="text-muted-foreground">
            No Verified run on the Aurora kernel has been uploaded yet. Community runs show on the{" "}
            <LabLink href="/matrix">matrix</LabLink>; this table counts Verified runs only.
          </p>
        </Section>
      ) : null}

      {page.chips.map((chip) => (
        <Section
          key={chip.chip}
          id={`chip-${chip.chip}`}
          title={chip.name}
          description={`${plural(chip.machines, "Verified machine")}, ${plural(chip.runs, "run")}: ${chip.models.join(", ")}. Aurora ${chip.aurora_versions.join(", ")}.`}
        >
          <Scroll label={chip.name}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Feature</th>
                  <th className={th}>On Aurora</th>
                  <th className={th}>Expected in Aurora</th>
                  <th className={th}>Asahi</th>
                  <th className={th}>Sources</th>
                </tr>
              </thead>
              <tbody>
                {page.features.map((f) => {
                  const cell = chip.cells[f.id];
                  if (!cell) return null;
                  const tested = cell.reports.length > 0;
                  return (
                    <tr key={f.id} data-feature={f.id} data-state={cell.state}>
                      <td className={td}>
                        <LabLink href={`/features/${f.id}`}>{f.name}</LabLink> <Layer layer={f.layer} />
                      </td>
                      <td className={td}>
                        <Badge state={cell.state}>{stateWords[cell.state] ?? cell.state}</Badge>
                        {tested ? <Quiet> {tallies(cell)}</Quiet> : null}
                      </td>
                      <td className={td}>{expected(cell.expected.aurora)}</td>
                      <td className={td}>{expected(cell.expected.asahi)}</td>
                      <td className={td}>
                        {tested ? (
                          <span className="inline-flex flex-wrap gap-x-2">
                            {cell.reports.map((url) => {
                              const path = reportPath(url);
                              return path ? (
                                <LabLink key={url} href={path} className="font-mono text-id">
                                  {path.slice("/reports/".length, "/reports/".length + 8)}
                                </LabLink>
                              ) : null;
                            })}
                            <Quiet>({cell.aurora_versions.join(", ")})</Quiet>
                          </span>
                        ) : (
                          <Quiet>–</Quiet>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Scroll>
        </Section>
      ))}

      {page.untested_chips.length ? (
        <Section id="untested-chips" title="Not yet verified">
          <p className="text-muted-foreground">
            No Verified run on Aurora yet on {page.untested_chips.join(", ")}. The{" "}
            <LabLink href="/features">feature pages</LabLink> show what the catalogue expects there.
          </p>
        </Section>
      ) : null}

      <Section id="sources" title="Sources">
        <ul className="grid gap-2 text-article">
          <li>
            On Aurora: {page.sources.runs} (from a Mac signed in as a member of the Omarchy M team) on the{" "}
            <code className="font-mono text-id">linux-aurora</code> kernel. Each machine counts once, with its latest run that
            tested the feature; machines that disagree make it partial.
          </li>
          <li>
            Expected in Aurora:{" "}
            <a href={page.sources.aurora.url} className="text-link hover:text-link-hover">
              {page.sources.aurora.title}
            </a>
            , feature catalogue v{page.catalogue_version}. {page.sources.aurora.note}
          </li>
          <li>
            As data: <Exports links={[{ Name: "aurora.json", Href: "/api/v1/aurora.json" }]} /> ({page.license.id}).
          </li>
        </ul>
      </Section>
    </>
  );
}
