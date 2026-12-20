import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge, PageHead, Quiet, Scroll, Section, table, td, th } from "@/components/results/bits";
import { Publish } from "@/components/results/publish";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/results/compares/[id]">): Promise<Metadata> {
  return { title: `Compare ${(await params).id} · Omarchy Mac Lab` };
}

// A Compare's report: published, for anyone; not yet published, for the
// Maintainers labd shows it to, with Publish where labd says they may.
export default async function ComparePage({ params, searchParams }: PageProps<"/results/compares/[id]">) {
  const { id } = await params;
  const page = await load(id, await searchParams);
  if (!page?.C) notFound();
  const c = page.C;
  const rows = c.Rows ?? [];
  const sides = c.Sides ?? [];
  return (
    <>
      <PageHead title={`Compare on ${page.Mac}`}>
        <span className="font-mono text-id">{c.Before}</span> (A) against <span className="font-mono text-id">{c.After}</span> (B),{" "}
        {c.Tier} tier{c.Bench ? ` of ${c.Bench}` : ""}. omarchy-m-test: {c.Regressed} regressed, {c.Fixed} fixed.
        {c.Hands ? ` A person: ${c.Hands}.` : ""}
      </PageHead>
      <div className="flex flex-wrap items-center gap-4">
        {c.Published ? (
          <Quiet>Published {c.Published}.</Quiet>
        ) : (
          <Quiet>Private to Maintainers until published.</Quiet>
        )}
        {c.CanPublish && !c.Published ? <Publish id={c.ID} /> : null}
      </div>

      <Section id="benchmarks" title="Benchmarks" className="[--panel-bg:var(--panel-comparison)]">
        <Scroll label="Benchmarks">
          <table className={table}>
            <thead>
              <tr>
                <th className={th}>Metric</th>
                <th className={`${th} text-right`}>A</th>
                <th className={`${th} text-right`}>B</th>
                <th className={`${th} text-right`}>Change</th>
                <th className={th}>Verdict</th>
                {c.MacOS ? (
                  <>
                    <th className={`${th} text-right`}>macOS</th>
                    <th className={th}>macOS against A</th>
                  </>
                ) : null}
                <th className={th}>Tolerance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.Name}>
                  <td className={td}>
                    {r.Name}
                    {r.Unit ? <Quiet> {r.Unit}</Quiet> : null}
                    {r.Note ? <Quiet className="block text-caption">{r.Note}</Quiet> : null}
                  </td>
                  <td className={`${td} text-right font-mono text-data`}>{r.A}</td>
                  <td className={`${td} text-right font-mono text-data`}>{r.B}</td>
                  <td className={`${td} text-right font-mono text-data`}>{r.Delta}</td>
                  <td className={td}>
                    <Badge state={r.Class}>{r.Verdict}</Badge>
                  </td>
                  {c.MacOS ? (
                    <>
                      <td className={`${td} text-right font-mono text-data`}>{r.MacOS}</td>
                      <td className={td}>
                        <span className="font-mono text-data">{r.MacOSDelta}</span> <Badge state={r.MacOSClass}>{r.MacOSVerdict}</Badge>
                        {r.MacOSNote ? <Quiet className="block text-caption">{r.MacOSNote}</Quiet> : null}
                      </td>
                    </>
                  ) : null}
                  <td className={td}>
                    <Quiet className="font-mono text-data">{r.Tolerance}</Quiet>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
        {c.Checks?.length ? (
          <div className="grid gap-1">
            <p className="text-caption text-muted-foreground">omarchy-m-test checks that are not a pass on both sides:</p>
            <ul className="grid gap-1">
              {c.Checks.map((check) => (
                <li key={check.id}>
                  <span className="font-mono text-id">{check.id}</span> A {check.a}, B {check.b}:{" "}
                  <Badge state={check.change === "regressed" ? "job-bad" : check.change === "fixed" ? "job-ok" : ""}>{check.change}</Badge>
                  {check.note ? <Quiet> ({check.note})</Quiet> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Section>

      <Section id="sides" title="Sides">
        <Scroll label="Sides">
          <table className={table}>
            <thead>
              <tr>
                {["Side", "Set", "Boot", "Kernel", "GPU firmware", "SIO", "Thunderbolt", "Failed units", "omarchy-m-test"].map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sides.map((s) => (
                <tr key={s.Side}>
                  <td className={td}>{s.Side}</td>
                  <td className={`${td} font-mono text-id`}>{s.Set}</td>
                  <td className={td}>
                    {s.Boot}
                    {s.BootIn ? <Quiet> in {s.BootIn}</Quiet> : null}
                    {s.Error ? <span className="block text-result-partial">{s.Error}</span> : null}
                  </td>
                  <td className={`${td} font-mono text-id`}>{s.Kernel}</td>
                  <td className={td}>{s.GPUFirmware}</td>
                  <td className={td}>{s.SIO}</td>
                  <td className={td}>{s.Thunderbolt}</td>
                  <td className={td}>{s.FailedUnits}</td>
                  <td className={td}>{s.OMT}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
        {sides.map((s) => (
          <div key={`more-${s.Side}`} className="grid gap-1">
            {s.Packages?.length ? (
              <>
                <p className="text-caption text-muted-foreground">{s.Side} installed:</p>
                <ul className="grid gap-0.5 font-mono text-id">
                  {s.Packages.map((p) => (
                    <li key={p.name}>
                      {p.name} {p.version} <Quiet>{p.sha256}</Quiet>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {s.Journal ? (
              <>
                <p className="text-caption text-muted-foreground">{s.Side}&apos;s candidate journal, its end:</p>
                <pre className="overflow-x-auto rounded-md bg-surface-inset px-3 py-2 font-mono text-data">{s.Journal}</pre>
              </>
            ) : null}
          </div>
        ))}
      </Section>
    </>
  );
}
