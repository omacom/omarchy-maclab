import Link from "@/components/link";
import type { ReactNode } from "react";
import type { Verdict } from "@/app/(lab)/releases/data";
import { Ask, type Reply } from "@/components/ask-twice";
import { ChipRow } from "@/components/chip-head";
import { LabPage, Quiet, t, Tag } from "@/components/lab-page";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { byChip, chipIn } from "@/lib/chips";
import type { ReleaseOpen, ReleaseRow, ReleasesData, StateBadge } from "@/lib/shapes";
import { cn } from "@/lib/utils";
import { VerdictForm } from "./verdict-form";

const link = "text-link underline underline-offset-2 hover:text-link-hover";

export type ReleasesSend = {
  verdict: (release: string, state: Verdict, confirm: boolean, note: string) => Promise<Reply>;
  promote: (release: string, mac: string, job: string, confirm: boolean) => Promise<Reply>;
};

const verdictColour: Record<string, string> = {
  "state-qualified": "text-result-passed",
  "state-not-qualified": "text-result-failed",
  "state-revoked": "text-result-partial",
};

function State({ state }: { state: StateBadge }) {
  return <Tag className={verdictColour[state.Class] ?? "text-muted-foreground"}>{state.Words}</Tag>;
}

// Releases, for the M team and Maintainers: every Release whose manifest is
// frozen, newest first, one opened in place.
export function ReleasesView({ data, send }: { data: ReleasesData; send: ReleasesSend }) {
  const rows = data.Rows ?? [];
  return (
    <LabPage
      title="Releases"
      subtitle={
        <>
          Every Release whose manifest is frozen, newest first. Freezing a Release and starting an Installed run stay in{" "}
          <code className="font-mono text-id">lab</code>.
        </>
      }
    >
      {data.Refused && (
        <p role="alert" className="text-destructive">
          {data.Refused}
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Releases ({rows.length})</CardTitle>
        </CardHeader>
        <div tabIndex={0} className={cn(t.scroll, "mt-4")}>
          {rows.length ? (
            <table className={t.table}>
              <thead>
                <tr>
                  <th className={t.head}>Release</th>
                  <th className={t.head}>Frozen</th>
                  <th className={t.head}>Verdict</th>
                  <th className={t.head}>Coverage</th>
                  <th className={t.head}>Promoted</th>
                  <th className={t.head}>Candidate set</th>
                </tr>
              </thead>
              <tbody>{rows.map((r) => <Row key={r.Name} row={r} send={send} />)}</tbody>
            </table>
          ) : (
            <p className="text-muted-foreground">No Release yet: one is listed once its manifest is frozen.</p>
          )}
        </div>
      </Card>
    </LabPage>
  );
}

function Row({ row: r, send }: { row: ReleaseRow; send: ReleasesSend }) {
  const isOpen = !!r.Open;
  return (
    <>
      <tr id={`release-${r.Name}`} className={cn(t.row, isOpen && "bg-surface-raised")}>
        <td className={cn(t.cell, "whitespace-nowrap")}>
          <Link href={r.Path} aria-expanded={isOpen} className="font-medium hover:text-link">
            <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span> {r.Name}
          </Link>
        </td>
        <td className={t.cell}>
          {r.FrozenBy ? `@${r.FrozenBy}` : <Quiet>not known</Quiet>}
          {r.FrozenAt && <Quiet className="ml-2 whitespace-nowrap">{r.FrozenAt}</Quiet>}
        </td>
        <td className={cn(t.cell, "whitespace-nowrap")}>
          <State state={r.State} />
          {r.StateDay && <Quiet className="ml-2">{r.StateDay}</Quiet>}
        </td>
        <td className={t.cell}>{r.Coverage}</td>
        <td className={t.cell}>{r.Promoted}</td>
        <td className={t.cell}>
          {r.Sets?.length ? (
            r.Sets.map((s, i) => (
              <span key={s.Name}>
                {i > 0 && ", "}
                <Link href={s.Path} className={link}>
                  {s.Name}
                </Link>
              </span>
            ))
          ) : (
            <Quiet>–</Quiet>
          )}
        </td>
      </tr>
      {r.Open && (
        <tr className="bg-surface-raised">
          <td colSpan={6} className="px-3 pb-5">
            <Opened name={r.Name} o={r.Open} send={send} />
          </td>
        </tr>
      )}
    </>
  );
}

function Block({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={cn("grid content-start gap-2", wide && "lg:col-span-2")}>
      <h3 className="text-caption font-medium text-ink-secondary">{title}</h3>
      {children}
    </section>
  );
}

const quiet = "text-caption text-muted-foreground";

function Opened({ name, o, send }: { name: string; o: ReleaseOpen; send: ReleasesSend }) {
  return (
    <div className="grid gap-6 pt-3 lg:grid-cols-2">
      <Block title="What it is">
        <p>Kernel {o.Kernel ? <span className="font-mono text-id">{o.Kernel}</span> : <Quiet>not named</Quiet>}</p>
        {o.Packages?.length ? (
          <ul className="grid gap-0.5">
            {o.Packages.map((p) => (
              <li key={p.name}>
                {p.name} <Quiet className="font-mono text-id">{p.version}</Quiet>
              </li>
            ))}
          </ul>
        ) : (
          <p className={quiet}>No package.</p>
        )}
        {o.ApprovedBy?.length ? <p>Approved by {o.ApprovedBy.map((h) => `@${h}`).join(", ")}</p> : null}
      </Block>

      <Block title="Verdict">
        {(o.Warnings ?? []).map((w) => (
          <p key={w} className="text-caption text-warning">
            Warning: {w}. Nothing changes by itself.
          </p>
        ))}
        {(o.Record || o.Change) && (
          <>
            <VerdictForm change={o.Change} revoke={o.Revoke} send={send.verdict.bind(null, name)} />
            <p className={quiet}>The lab states what the verdict rests on, and asks again, before it records anything.</p>
          </>
        )}
        {o.Told && <p className={quiet}>{o.Told}</p>}
        {o.History?.length ? (
          <ol className="grid gap-1">
            {o.History.map((v, i) => (
              <li key={`${v.When}-${i}`} className="text-caption">
                <State state={v.State} /> @{v.By} <span className="font-mono text-data text-muted-foreground">{v.When}</span>{" "}
                <span className="text-ink-body">{v.Note}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className={quiet}>No verdict yet.</p>
        )}
      </Block>

      <Block title="Its Macs" wide>
        <p>{o.Coverage}</p>
        {o.Macs?.length ? (
          <div tabIndex={0} className={t.scroll}>
            <table className={t.table}>
              <thead>
                <tr>
                  <th className={t.head}>Mac</th>
                  <th className={t.head}>Configuration</th>
                  <th className={t.head}>Latest Installed run</th>
                  <th className={t.head}>Runs</th>
                  <th className={t.head}>Promoted</th>
                </tr>
              </thead>
              {byChip(o.Macs, (m) => chipIn(m.Configuration)).map(([chip, macs]) => (
                <tbody key={chip}>
                  <ChipRow chip={chip} columns={5} />
                  {macs.map((m) => (
                    <tr key={m.ID} id={m.ID} className={t.row}>
                      <td className={cn(t.cell, "font-mono text-id whitespace-nowrap")}>{m.Mac}</td>
                      <td className={t.cell}>{m.Configuration}</td>
                      <td className={t.cell}>
                        {m.Run ? (
                          <>
                            <Link href={m.RunPath} className={cn(link, "font-mono text-id")}>
                              {m.Run}
                            </Link>{" "}
                            <span title={m.RunOutcome}>{m.RunWords}</span>
                          </>
                        ) : (
                          <Quiet>none</Quiet>
                        )}
                      </td>
                      <td className={t.cell}>{m.Runs}</td>
                      <td className={cn(t.cell, "grid gap-1")}>
                        <span>
                          {m.Promoted || <Quiet>not promoted</Quiet>}
                          {m.Mark && <Tag className="ml-2 text-result-partial">{m.Mark}</Tag>}
                          {m.Never && <Quiet className="ml-2">{m.Never}</Quiet>}
                        </span>
                        {m.MayPromote && <Ask label="Promote" send={send.promote.bind(null, name, m.Mac, m.PassedRun)} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        ) : (
          <p className={quiet}>Its manifest names no Mac.</p>
        )}
        <p className={quiet}>
          A Promotion is a Maintainer&apos;s, under their own Lease on the Mac: it writes the Mac&apos;s Known-good kernel.
          Admin alone may also promote a free Mac without one.
        </p>
      </Block>
    </div>
  );
}
