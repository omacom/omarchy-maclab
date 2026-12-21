import Link from "@/components/link";
import type { ReactNode } from "react";
import type { BuildPage } from "@/app/(lab)/builds/[id]/data";
import type { LogReply } from "@/app/(lab)/builds/[id]/actions";
import { Ask, type Reply } from "@/components/ask-twice";
import { Copy } from "@/components/copy";
import { LabPage, Quiet, t } from "@/components/lab-page";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { BuildLog } from "./build-log";
import { AskedBy, BuildState } from "./parts";
import { isSet, megabytes, open, rowOf, short, whenDay } from "./words";

const link = "text-link underline underline-offset-2 hover:text-link-hover";

// The read relay of the web (ticket 143) passes these on from labd. An <a>
// takes no base path of its own: the build's, /next in the preview, is added.
const relayed = (path: string) => `${process.env.__NEXT_ROUTER_BASEPATH ?? ""}/relay${path}`;

// One build: what it is, who asked, its files and its log, followed live
// while it runs; Cancel, asked twice, while it is open.
export function BuildView({
  page,
  cancel,
  more,
}: {
  page: BuildPage;
  cancel: (confirm: boolean) => Promise<Reply>;
  more: (id: string, offset: number) => Promise<LogReply>;
}) {
  const b = page.build;
  const r = rowOf(b);
  const id = encodeURIComponent(b.id);
  const facts: [string, ReactNode][] = [
    ["Build", <Copy key="id" text={b.id} what="the build id" />],
    ["Asked by", <AskedBy key="a" asked={r.asked} />],
    ["Asked", r.when],
  ];
  if (isSet(b.started)) facts.push(["Started", `${whenDay(b.started)}${b.builder ? `, on ${b.builder}` : ""}`]);
  if (r.took) facts.push(["Took", r.took]);
  if (r.source) facts.push(["Source", r.source]);
  if (r.for || b.config_sha)
    facts.push([
      "Config",
      <span key="c">
        {r.for && `${r.for}'s`} {b.config_sha && <code className="font-mono text-id">{short(b.config_sha)}</code>}
      </span>,
    ]);
  if (b.artifact)
    facts.push([
      "Artifact",
      <span key="art" className="flex flex-wrap items-center gap-2">
        <Copy text={b.artifact} what="the artifact sha256" />
        {b.size ? <Quiet>{megabytes(b.size)}</Quiet> : null}
        {b.reused && <Quiet>reused</Quiet>}
      </span>,
    ]);

  return (
    <LabPage
      crumbs={[{ label: "Builds", href: "/builds" }]}
      title={`Build ${b.id}`}
      subtitle={`${r.what}${r.source ? `, from ${r.source}` : ""}.`}
    >
      <Card>
        <CardHeader>
          <CardTitle>Build</CardTitle>
        </CardHeader>
        <div className="mt-4 grid gap-4">
          <p className="flex flex-wrap items-center gap-2">
            <BuildState state={r.state} doing={r.doing} />
            {b.error && <span className="text-ink-body">{b.error}</span>}
          </p>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
            {facts.map(([term, value]) => (
              <div key={term} className="col-span-2 grid grid-cols-subgrid">
                <dt className="text-ink-secondary">{term}</dt>
                <dd className="min-w-0">{value}</dd>
              </div>
            ))}
          </dl>
          {open(b.state) && <Ask label="Cancel" danger send={cancel} />}
          {b.state === "done" && b.kind !== "package" && b.artifact && (
            <p>
              <Link
                href={`/boot?${new URLSearchParams({ ...(b.device && { mac: b.device }), sha: b.artifact })}`}
                className={link}
              >
                Boot this build on a Mac
              </Link>{" "}
              <Quiet>with your Lease{page.admin ? " or, as Admin, also on a free Mac without one" : ""}.</Quiet>
            </p>
          )}
        </div>
      </Card>

      {b.files?.length ? (
        <Card>
          <CardHeader>
            <CardTitle>Files ({b.files.length})</CardTitle>
          </CardHeader>
          <div tabIndex={0} className={cn(t.scroll, "mt-4")}>
            <table className={t.table}>
              <thead>
                <tr>
                  <th className={t.head}>File</th>
                  <th className={t.head}>Size</th>
                  <th className={t.head}>sha256</th>
                </tr>
              </thead>
              <tbody>
                {b.files.map((f) => (
                  <tr key={f.name} className={t.row}>
                    <td className={t.cell}>
                      <a href={relayed(`/api/builds/${id}/files/${encodeURIComponent(f.name)}`)} className={link}>
                        {f.name}
                      </a>
                    </td>
                    <td className={cn(t.cell, "whitespace-nowrap")}>{megabytes(f.size)}</td>
                    <td className={cn(t.cell, "max-w-80")}>
                      <Copy text={f.sha256} what={`the sha256 of ${f.name}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Log</CardTitle>
          {page.log.length > 0 && (
            <CardDescription>
              Its last lines.{" "}
              <a href={relayed(`/api/builds/${id}/log`)} className={link}>
                The whole log
              </a>
            </CardDescription>
          )}
        </CardHeader>
        <div className="mt-4">
          <BuildLog key={`${b.id}-${b.state}`} id={b.id} lines={page.log} partial={page.partial} offset={page.offset} state={b.state} more={more} />
        </div>
      </Card>
    </LabPage>
  );
}
