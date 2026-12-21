import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Copy } from "@/components/copy";
import { Badge, BuildSummary, IssueLink, LabLink, MacHandleView, PageHead, ResultCounts, RunBadge, Scroll, Section, table, td, th } from "@/components/results/bits";
import { stateWords } from "@/lib/results/states";
import { cn } from "@/lib/utils";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/results/reports/[id]">): Promise<Metadata> {
  return { title: `Report ${(await params).id} · Omarchy Mac Lab` };
}

const statusTone: Record<string, string> = {
  pass: "text-result-passed",
  fail: "text-result-failed",
  gap: "text-chart-3",
  skip: "text-muted-foreground",
};

// One report: the machine, its build, each check with its result, and the
// hardware inventory. A Hidden report reaches only the viewers labd shows it
// to, and says it is hidden. Who the Mac was signed in as when it came is
// shown to nobody: labd's answer does not carry it.
export default async function ReportPage({ params, searchParams }: PageProps<"/results/reports/[id]">) {
  const { id } = await params;
  const r = await load(id, await searchParams);
  if (!r) notFound();
  return (
    <>
      <PageHead title={r.model}>
        {r.tool} report <Copy text={r.id} what="report id" />
      </PageHead>
      <p className="flex flex-wrap items-center gap-2">
        <RunBadge verified={r.verified} long />
        {r.hidden ? (
          <span id="hidden">
            <Badge state="hidden">hidden by a Maintainer</Badge>
          </span>
        ) : null}
      </p>

      <Section id="machine" title="Machine">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
          {r.machine.map((m) => (
            <div key={m.label} className="contents">
              <dt className="text-caption text-ink-secondary">{m.label}</dt>
              <dd className="m-0">{m.href ? <LabLink href={m.href}>{m.value}</LabLink> : m.value}</dd>
            </div>
          ))}
          {r.build ? <>
            <dt className="text-caption text-ink-secondary">build</dt>
            <dd className="m-0"><BuildSummary build={r.build} /></dd>
          </> : null}
          <dt className="text-caption text-ink-secondary">Mac handle</dt>
          <dd className="m-0" id="mac-handle">
            <MacHandleView mac={r.mac} />
          </dd>
          <dt className="text-caption text-ink-secondary">results</dt>
          <dd className="m-0">
            <ResultCounts counts={r.counts} />
          </dd>
          {r.unattended ? (
            <>
              <dt className="text-caption text-ink-secondary">run</dt>
              <dd className="m-0" id="unattended">
                unattended: nobody was at the Mac, so only the automatic checks ran
              </dd>
            </>
          ) : null}
          {r.byLab ? (
            <>
              <dt className="text-caption text-ink-secondary">run</dt>
              <dd className="m-0" id="run-by-the-lab">
                run by the lab
              </dd>
            </>
          ) : null}
        </dl>
      </Section>

      <Section id="packages" title={`Packages (${r.packages.length})`}>
        <table className={table}>
          <tbody>
            {r.packages.map((p) => (
              <tr key={p.name}>
                <td className={`${td} font-mono text-id`}>{p.name}</td>
                <td className={`${td} font-mono text-id`}>{p.version}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section id="checks" title="Checks">
        {r.sections.map((section) => (
          <div key={section.name} className="grid gap-2">
            <h3 className="text-ui font-medium">{section.name}</h3>
            <ul className="grid">
              {section.checks.map((c) => (
                <li key={c.id} id={`check-${c.id}`} className="grid gap-1 border-b border-rule-grid py-2">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className={cn("w-10 font-mono text-data", statusTone[c.status])}>{c.statusLabel}</span>
                    <span className="font-mono text-id">{c.id}</span>
                    {c.outcome ? (
                      <>
                        {c.outcome.unconfirmed ? (
                          <span title="Answered by pressing Enter (the default), not a typed y: not counted in the matrix">
                            <Badge state="">{c.outcome.words ?? stateWords[c.outcome.state] ?? c.outcome.key} (unconfirmed)</Badge>
                          </span>
                        ) : (
                          <Badge state={c.outcome.state}>{c.outcome.words ?? stateWords[c.outcome.state] ?? c.outcome.key}</Badge>
                        )}
                        {c.outcome.feature ? (
                          <span className="text-caption text-ink-secondary">
                            <LabLink href={c.outcome.href || `/features/${c.outcome.feature}`}>{c.outcome.feature}</LabLink>, {c.outcome.layer} layer
                          </span>
                        ) : null}
                      </>
                    ) : null}
                    {c.regression ? <LabLink href={c.regression.Href} title={c.regression.Title}>regression</LabLink> : null}
                    <IssueLink issue={c.issue ?? null} />
                    {c.score ? (
                      <span className="text-caption">
                        score <strong className="font-mono font-medium">{c.score.value}</strong> {c.score.unit} ({c.score.tool}, suite{" "}
                        {c.score.suite}) · <LabLink href={c.score.compare || `/models/${r.board}#benchmarks`}>compare</LabLink>
                      </span>
                    ) : null}
                  </span>
                  {c.evidence ? (
                    <pre role="region" tabIndex={0} aria-label={`Evidence for ${c.id}`} className="overflow-x-auto rounded-md bg-surface-inset px-3 py-2 font-mono text-data text-ink-secondary">
                      {c.evidence}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Section>

      {r.inventory ? (
        <Section id="inventory" title="Hardware inventory">
          {r.inventory.nodes ? (
            <>
              <p className="text-article">
                {r.inventory.nodes.total} hardware nodes: {r.inventory.nodes.bound} claimed by a driver, {r.inventory.nodes.none} with no
                device of their own,{" "}
                {r.inventory.nodes.containers ? `${r.inventory.nodes.containers} bus or register containers with no driver of their own, ` : ""}
                {r.inventory.nodes.disabled} disabled, {r.inventory.nodes.unclaimed} unclaimed.
              </p>
              <h3 className="text-ui font-medium">Unknown hardware</h3>
              {r.inventory.unknown.length ? (
                <ul className="grid gap-1">
                  {r.inventory.unknown.map((u) => (
                    <li key={u.compatible}>
                      <code className="font-mono text-id">{u.compatible}</code> ({u.nodes}): {u.outcome}, no driver claimed it
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">
                  None: every node on this Mac is either claimed by a driver or known to the feature catalogue.
                </p>
              )}
              {r.inventory.known.length ? (
                <>
                  <h3 className="text-ui font-medium">Known hardware no driver claimed</h3>
                  <ul className="grid gap-1">
                    {r.inventory.known.map((k) => (
                      <li key={k.compatible}>
                        <code className="font-mono text-id">{k.compatible}</code> ({k.nodes}): {k.outcome} ({k.feature}, {k.layer} layer)
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </>
          ) : (
            <p className="text-muted-foreground">The device tree or the list of bound drivers couldn&apos;t be read on this Mac.</p>
          )}
          {r.inventory.config ? (
            <>
              <h3 className="text-ui font-medium">Kernel build options</h3>
              <p className="text-article">
                {r.inventory.config.options} differ from Asahi&apos;s {r.inventory.config.reference}
                {r.inventory.config.listed}.
              </p>
              {r.inventory.config.differences.length ? (
                <Scroll label="Kernel build options">
                  <table className={table}>
                    <thead>
                      <tr>
                        <th className={th}>option</th>
                        <th className={th}>Asahi</th>
                        <th className={th}>this kernel</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.inventory.config.differences.map((d) => (
                        <tr key={d.option}>
                          <td className={`${td} font-mono text-id`}>{d.option}</td>
                          <td className={td}>{d.asahi}</td>
                          <td className={td}>{d.kernel}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Scroll>
              ) : null}
            </>
          ) : null}
        </Section>
      ) : null}

      <p className="text-caption">
        <LabLink href={`/models/${r.board}`}>More on this Mac</LabLink>.
      </p>
    </>
  );
}
