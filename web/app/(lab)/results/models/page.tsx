import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge, LabLink, None, PageHead, Quiet, Scroll, Section, table, td, th } from "@/components/results/bits";
import { ChipRow } from "@/components/chip-head";
import { byChip, chipIn } from "@/lib/chips";
import { load } from "./data";

export const metadata: Metadata = { title: "Models · Omarchy Mac Lab" };

export default async function ModelsPage({ searchParams }: PageProps<"/results/models">) {
  const page = await load(await searchParams);
  if (!page) notFound();
  return (
    <>
      <PageHead title="Models">Every Apple Silicon Mac, how far Omarchy has brought it up, and which still need testing.</PageHead>

      <Section
        id="lineup"
        title="Bring-up"
        description={`${page.TestedWords} of ${page.Boards} tested. Untested: ${page.Untested || "none"}.`}
      >
        <Scroll label="Bring-up">
          <table className={table}>
            <thead>
              <tr>
                <th className={th}>Mac</th>
                <th className={th}>GPU</th>
                <th className={th}>Native display</th>
                <th className={th}>Testing</th>
              </tr>
            </thead>
            {byChip(page.Lineup ?? [], (row) => row.ChipName).map(([chip, rows]) => (
              <tbody key={chip}>
                <ChipRow chip={chip} columns={4} />
                {rows.map((row) => (
                  <tr key={row.Name} data-chip={row.Chip}>
                    <td className={td}>
                      <span className="font-medium">{row.Name}</span> <Quiet>({row.BoardNames})</Quiet>
                      <br />
                      <Quiet className="text-caption">{row.ChipName}</Quiet>
                    </td>
                    {(row.Statuses ?? []).map((status) => (
                      <td key={status.Area} className={td} title={status.Title || undefined} data-area={status.Area}>
                        <Badge state={status.Badge.State}>{status.Badge.Label}</Badge>
                        {status.Unconfirmed ? " (unconfirmed)" : null}
                        {status.Note ? <Quiet className="block text-caption">{status.Note}</Quiet> : null}
                        {(status.Boards ?? []).map((b) => (
                          <div key={b.Board} title={b.Title} className="text-caption">
                            {b.Name}: <Badge state={b.Badge.State}>{b.Badge.Label}</Badge>
                            {b.Unconfirmed ? " (unconfirmed)" : null}
                          </div>
                        ))}
                      </td>
                    ))}
                    <td className={td}>
                      {(row.Testing ?? []).map((t) => (
                        <div key={t.Board} className="text-caption">
                          {t.Tested ? (
                            <>
                              <LabLink href={t.Href}>{t.Name}</LabLink>: {t.Runs}
                              {t.Verified ? `, ${t.Verified} verified` : null}, <Quiet>last {t.Last}</Quiet>
                            </>
                          ) : (
                            <>
                              {t.Name}: <Badge state="not-tested">needs testing</Badge>
                            </>
                          )}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </Scroll>
        <p className="text-caption text-muted-foreground">
          GPU and native display: what uploaded runs on that Mac found, each machine&apos;s latest run. Verified runs count
          on their own; Community runs are unconfirmed until {page.Agreement} machines agree. A Mac nobody has tested shows
          what the feature catalogue expects from Asahi and Aurora.
        </p>
      </Section>

      <Section id="models" title="Macs with reports">
        {page.Models?.length ? (
          <Scroll label="Macs with reports">
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Mac</th>
                  <th className={th}>Chip</th>
                  <th className={th}>Board</th>
                  <th className={th}>Stacks / versions</th>
                  <th className={th}>Reports</th>
                </tr>
              </thead>
              {byChip(page.Models, (m) => chipIn(m.Chip) || chipIn(m.Name)).map(([chip, models]) => (
                <tbody key={chip}>
                  <ChipRow chip={chip} columns={5} />
                  {models.map((m) => (
                    <tr key={m.Board} id={`model-${m.Board}`}>
                      <td className={td}>
                        <LabLink href={m.Href}>{m.Name}</LabLink>
                      </td>
                      <td className={td}>{m.Chip}</td>
                      <td className={td}>
                        <Quiet className="font-mono text-id">
                          {m.Board} · {m.SoC}
                        </Quiet>
                      </td>
                      <td className={td}>{m.Labels}</td>
                      <td className={`${td} font-mono text-data`}>{m.Reports}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </Scroll>
        ) : (
          <None>No reports yet.</None>
        )}
      </Section>
    </>
  );
}
