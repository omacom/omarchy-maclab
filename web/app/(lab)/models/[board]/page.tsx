import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Expected, LabLink, Layer, None, PageHead, Quiet, Scroll, Section, table, td, th } from "@/components/results/bits";
import { RunList } from "@/components/results/run-list";
import { Legend, Result } from "@/components/results/square";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/models/[board]">): Promise<Metadata> {
  return { title: `${(await params).board} · Omarchy Mac Lab` };
}

export default async function ModelPage({ params, searchParams }: PageProps<"/models/[board]">) {
  const { board } = await params;
  const page = await load(board, await searchParams);
  if (!page) notFound();
  // This page contains measured results only. Reserve ticks for defaults.
  const pass = (glyph: string) => glyph === page.Legend.Works ? "Pass" : glyph;
  const configurations = page.Configurations ?? [];
  return (
    <>
      <LabLink href="/models">← All models</LabLink>
      <PageHead title={page.Name}>
        {page.Chip} · {page.Generation} generation · SoC {page.SoC} · board {page.Board}
      </PageHead>

      <Section id="features" title="Features" className="[--panel-bg:var(--panel-results)]">
        <ol aria-label="Tested builds" className="grid gap-1 text-caption">
          {configurations.map((c) => (
            <li key={c.N} id={`configuration-${c.N}`}>
              <span className="font-mono text-id">#{c.N}</span> {c.Label}
            </li>
          ))}
        </ol>
        <Scroll label="Features">
          <table className={table}>
            <thead>
              <tr>
                <th scope="col" className={th}>
                  Feature
                </th>
                <th scope="col" className={th}>
                  Asahi
                </th>
                <th scope="col" className={th}>
                  Aurora
                </th>
                <th scope="col" className={th}>
                  Omarchy
                </th>
                {configurations.map((c) => (
                  <th key={c.N} scope="col" className={th}>
                    <a href={`#configuration-${c.N}`} title={c.Label} aria-label={`Build ${c.N}: ${c.Label}`} className="font-mono text-link underline underline-offset-2 hover:text-link-hover">
                      #{c.N}
                    </a>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(page.Features ?? []).map((f) => (
                <tr key={f.ID} id={`feature-${f.ID}`}>
                  <th scope="row" className={`${td} font-normal`}>
                    <LabLink href={f.Href}>{f.Name}</LabLink> <Layer layer={f.Layer} />
                  </th>
                  {(f.Expected ?? []).map((e, i) => (
                    <td key={i} className={td}>
                      <Expected words={e.Words} className={e.Class} />
                    </td>
                  ))}
                  {(f.Cells ?? []).map((cell, i) => (
                    <td key={i} className={td}>
                      <Result cell={{ ...cell, Glyph: pass(cell.Glyph), Tip: { ...cell.Tip, Glyph: pass(cell.Tip.Glyph) } }} id={`m-${f.ID}-${i}`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
        <Legend legend={{
          ...page.Legend, Works: "Pass",
          States: (page.Legend.States ?? []).map(s => ({ ...s, Glyph: pass(s.Glyph) })),
        }} />
      </Section>

      {page.Scores?.length ? (
        <Section id="benchmarks" title="Benchmarks" description="Bars are against the best Mac on the same benchmark; each score links to its run.">
          <Scroll label="Benchmarks">
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Benchmark</th>
                  <th className={th}>Stack / version</th>
                  <th className={th}>Score</th>
                  <th className={th}>Machines</th>
                  <th className={th}>Tool</th>
                </tr>
              </thead>
              <tbody>
                {page.Scores.map((s) => (
                  <tr key={`${s.Benchmark}-${s.Label}`}>
                    <td className={td}>
                      {s.BenchmarkName} <Quiet>suite {s.Suite}</Quiet>
                    </td>
                    <td className={td}>{s.Label}</td>
                    <td className={td}>
                      <span className="flex items-center gap-2">
                        <svg aria-hidden="true" viewBox="0 0 100 1" preserveAspectRatio="none" className="h-1 w-24 fill-bar-fill">
                          <rect width="100" height="1" className="fill-bar-track" />
                          <rect width={Math.min(100, Number(s.Share) || 0)} height="1" />
                        </svg>
                        <LabLink href={s.ScoreHref} className="font-mono text-data">
                          {s.Score}
                        </LabLink>{" "}
                        <Quiet>{s.Unit}</Quiet>
                      </span>
                    </td>
                    <td className={`${td} font-mono text-data`}>{s.Machines}</td>
                    <td className={td}>
                      <Quiet>{s.Tools}</Quiet>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        </Section>
      ) : null}

      <Section id="performance" title="Performance">
        {page.Performance?.length ? (
          <ul className="grid gap-1">
            {page.Performance.map((p) => (
              <li key={p.Href}>
                <LabLink href={p.Href}>{p.Cores}</LabLink>
                {p.Overall.Has ? (
                  <>
                    {" "}
                    <span className="font-mono text-data">{p.Overall.Text}</span> <Quiet>{p.Of}</Quiet>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <None>No Performance run on this model yet.</None>
        )}
        <p className="text-caption text-muted-foreground">
          <LabLink href={page.PerformanceHref}>Performance</LabLink> compares Omarchy with macOS on the same Macs,
          Configuration by Configuration.
        </p>
      </Section>

      <Section id="reports" title="Reports">
        {page.Reports?.length ? <RunList runs={page.Reports} label="Reports" /> : <None>No reports yet.</None>}
      </Section>
    </>
  );
}
