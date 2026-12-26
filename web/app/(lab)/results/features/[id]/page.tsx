import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { ChipRow } from "@/components/chip-head";
import { Expected, LabLink, Layer, None, PageHead, Quiet, Scroll, Section, table, td, th } from "@/components/results/bits";
import { FilterBar } from "@/components/results/filter-bar";
import { Builds } from "@/components/results/builds";
import { Legend, Result } from "@/components/results/square";
import { byChip, chipIn } from "@/lib/chips";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/results/features/[id]">): Promise<Metadata> {
  return { title: `${(await params).id} · Omarchy Mac Lab` };
}

export default async function FeaturePage({ params, searchParams }: PageProps<"/results/features/[id]">) {
  const { id } = await params;
  const page = await load(id, await searchParams);
  if (!page) notFound();
  const results = page.Results ?? [];
  const checks = page.Checks ?? [];
  return (
    <>
      <PageHead title={page.Name}>
        <Layer layer={page.Layer} /> {page.LayerWords}
        {page.BuildsOn ? (
          <>
            {" · builds on "}
            <LabLink href={page.BuildsOnHref}>{page.BuildsOn}</LabLink>
          </>
        ) : null}
      </PageHead>
      {page.Note ? <p className="text-article">{page.Note}</p> : null}
      <FilterBar bar={page.Bar} />

      <Section id="results" title="Results" className="[--panel-bg:var(--panel-results)]">
        {results.length ? (
          <>
            <Scroll label="Results">
              <table className={table}>
                <thead>
                  <tr>
                    <th className={th}>Mac · stack</th>
                    <th className={th}>Result</th>
                    <th className={th}>Machines</th>
                    <th className={th}>Last tested</th>
                  </tr>
                </thead>
                {byChip(results.map((r, i) => ({ r, i })), ({ r }) => chipIn(r.Name)).map(([chip, rows]) => (
                  <Fragment key={chip}>
                    <tbody>
                      <ChipRow chip={chip} columns={4} />
                    </tbody>
                    {rows.map(({ r, i }) => (
                      <Builds
                        key={r.HistoryID || i}
                        id={r.HistoryID || `history-${i}`}
                        count={(r.Builds ?? []).length}
                        head={
                          <>
                            <td className={td}>
                              <LabLink href={r.Href}>{r.Name}</LabLink> <Quiet>{r.StackWords}</Quiet>
                            </td>
                            <td className={td}>
                              <Result cell={r.Cell} id={`s-${i}`} />
                            </td>
                            <td className={td}>{r.Words}</td>
                            <td className={td}>
                              {r.Day ? (
                                <LabLink href={r.DayHref} title={r.DayTitle} className="font-mono text-data">
                                  {r.Day}
                                </LabLink>
                              ) : null}
                            </td>
                          </>
                        }
                        rows={(r.Builds ?? []).map((b, j) => (
                          <tr key={`${b.BuildID}-${j}`} data-build={b.BuildID}>
                            <td className={`${td} pl-4`}>
                              {b.Version}
                              {b.Build ? <Quiet> · build {b.Build}</Quiet> : null}
                            </td>
                            <td className={td}>
                              <Result cell={b.Cell} id={`s-${i}-${j}`} />
                            </td>
                            <td className={td}>{b.Words}</td>
                            <td className={td}>
                              <LabLink href={b.Href} className="font-mono text-data">
                                {b.Day}
                              </LabLink>
                            </td>
                          </tr>
                        ))}
                      />
                    ))}
                  </Fragment>
                ))}
              </table>
            </Scroll>
            <Legend legend={page.Legend} />
          </>
        ) : (
          <None>
            No report{page.Any ? " matching these filters" : ""} has tested this yet
            {checks.length ? "" : ": no check covers it in this version of the test suite"}.
          </None>
        )}
        {checks.length ? (
          <p className="text-caption text-muted-foreground">
            Tested by{" "}
            {checks.map((c, i) => (
              <span key={c}>
                {i ? ", " : ""}
                <code className="font-mono text-id">{c}</code>
              </span>
            ))}
            .
          </p>
        ) : null}
      </Section>

      <Section id="expected" title="Expected per chip">
        <Scroll label="Expected per chip">
          <table className={table}>
            <thead>
              <tr>
                <th className={th}>Chip</th>
                <th className={th}>Asahi</th>
                <th className={th}>Aurora</th>
                <th className={th}>Omarchy</th>
              </tr>
            </thead>
            <tbody>
              {(page.Chips ?? []).map((chip) => (
                <tr key={chip.Key} id={`chip-${chip.Key}`}>
                  <td className={td}>{chip.Name}</td>
                  {(chip.Expected ?? []).map((e, i) => (
                    <td key={i} className={`${td} whitespace-nowrap`}>
                      <Expected words={e.Words} className={e.Class} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
        {page.PerBoard ? <p className="text-caption text-muted-foreground">Per board: {page.PerBoard}.</p> : null}
      </Section>
    </>
  );
}
