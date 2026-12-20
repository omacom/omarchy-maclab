import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge, LabLink, None, PageHead, Quiet, Scroll, Section, table, td, th } from "@/components/results/bits";
import { load } from "./data";

export const metadata: Metadata = { title: "Compares · Omarchy Mac Lab" };

// Every Compare on every Mac, newest first: what labd lists to a
// Maintainer. Anyone else is answered "not found".
export default async function ComparesPage({ searchParams }: PageProps<"/results/compares">) {
  const page = await load(await searchParams);
  if (!page) notFound();
  const rows = page.Compares ?? [];
  return (
    <>
      <PageHead title="Compares">
        Every Compare on every Mac, newest first. A Compare is private to Maintainers until one publishes it; then it has
        its own public page. Queue one with <code className="font-mono text-id">lab compare</code>.
      </PageHead>
      <Section id="compares" title={`Compares (${rows.length})`}>
        {rows.length ? (
          <Scroll label="Compares">
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Job</th>
                  <th className={th}>Mac</th>
                  <th className={th}>Before → after</th>
                  <th className={th}>Tier</th>
                  <th className={th}>Report</th>
                  <th className={th}>Published</th>
                  <th className={th}>When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.ID} id={`job-${c.ID}`}>
                    <td className={`${td} whitespace-nowrap`}>
                      <LabLink href={`/compares/${c.ID}`} className="font-mono text-id">
                        {c.ID}
                      </LabLink>{" "}
                      <Quiet className="text-caption">
                        (<LabLink href={`/jobs/${c.ID}`}>job</LabLink>)
                      </Quiet>
                    </td>
                    <td className={td}>
                      <LabLink href={`/macs/${c.Mac}`}>{c.Mac}</LabLink>
                    </td>
                    <td className={`${td} font-mono text-id`}>
                      {c.Before} → {c.After}
                    </td>
                    <td className={td}>
                      {c.Tier}
                      {c.MacOS ? <Quiet> · macOS</Quiet> : null}
                      {c.Hands ? <Quiet> · a person</Quiet> : null}
                    </td>
                    <td className={td}>
                      <Badge state={c.StateClass}>{c.State}</Badge> {c.Verdicts}
                    </td>
                    <td className={td}>
                      {c.Published ? (
                        <>
                          <LabLink href={c.Href}>published</LabLink> <Quiet>{c.Published}</Quiet>
                        </>
                      ) : (
                        <Quiet>private</Quiet>
                      )}
                    </td>
                    <td className={`${td} font-mono text-data whitespace-nowrap`}>{c.When}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <None>No Compare has run yet.</None>
        )}
      </Section>
    </>
  );
}
