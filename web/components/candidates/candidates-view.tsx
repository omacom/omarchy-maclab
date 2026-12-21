import { webHref } from "@/lib/results/href";
import Link from "next/link";
import type { ReactNode } from "react";
import { LabPage, Quiet, t, Tag } from "@/components/lab-page";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BuildView, CandidatePage, CandidatesPage, FindingView, MatrixView, RunView } from "@/lib/shapes";
import { cn } from "@/lib/utils";

const link = "text-link underline underline-offset-2 hover:text-link-hover";

// How a set stands, and a result's state: each in its word.
const verdictColour: Record<string, string> = {
  ready: "text-result-passed",
  blocked: "text-result-failed",
};
const stateColour: Record<string, string> = {
  works: "text-result-passed",
  partial: "text-result-partial",
  regression: "text-result-failed",
  fails: "text-result-failed",
};

// Candidate sets, for anyone: runs on candidate images, grouped by the set
// they were built from, and every build a run was on.
export function CandidatesView({ page }: { page: CandidatesPage }) {
  const sets = page.Sets ?? [];
  const builds = page.Builds ?? [];
  return (
    <LabPage
      title="Candidate sets"
      subtitle="Runs on candidate images, grouped by the candidate set they were built from. Only Verified runs count for a set. Where the lab has judged a Release with a set's packages, its verdict is beside the set's result."
    >
      <Card>
        <CardHeader>
          <CardTitle>Candidate sets</CardTitle>
        </CardHeader>
        <div tabIndex={0} className={cn(t.scroll, "mt-4")}>
          {sets.length ? (
            <table className={t.table}>
              <thead>
                <tr>
                  <th className={t.head}>Candidate set</th>
                  <th className={t.head}>Latest run</th>
                  <th className={t.head}>Runs</th>
                  <th className={t.head}>Verified runs</th>
                  <th className={t.head}>Models</th>
                  <th className={t.head}>Result</th>
                </tr>
              </thead>
              <tbody>
                {sets.map((s) => (
                  <tr key={s.Name} id={`candidate-${s.Name}`} data-verdict={s.Verdict} className={t.row}>
                    <td className={t.cell}>
                      <Link href={webHref(s.Href)} className={link}>
                        {s.Name}
                      </Link>
                    </td>
                    <td className={cn(t.cell, "whitespace-nowrap font-mono text-id")}>{s.Latest}</td>
                    <td className={t.cell}>{s.Runs}</td>
                    <td className={t.cell}>{s.Verified}</td>
                    <td className={t.cell}>{s.Models}</td>
                    <td className={t.cell}>
                      <span className={verdictColour[s.Verdict] ?? "text-muted-foreground"}>{s.Words}</span>
                      {s.Lab && <div className="text-caption text-ink-secondary">{s.Lab}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-muted-foreground">No runs on candidate images yet.</p>
          )}
        </div>
      </Card>

      <Card id="builds">
        <CardHeader>
          <CardTitle>Builds</CardTitle>
          <CardDescription>
            Every build a run was on: the Omarchy runtime&apos;s commit and build stamp, with its kernel and boot package.
            Its candidate set is the one the image names, or a known set built with exactly its omarchy package (matched:
            shown, not counted for the set).
          </CardDescription>
        </CardHeader>
        <div tabIndex={0} className={cn(t.scroll, "mt-4")}>
          {builds.length ? (
            <table className={t.table}>
              <thead>
                <tr>
                  {["Build", "Linux Aurora", "Boot package", "Candidate set", "Latest run", "Runs", "Verified runs", "Models", "Tool versions"].map((h) => (
                    <th key={h} className={t.head}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {builds.map((b) => (
                  <tr key={b.BuildID} data-build={b.BuildID} className={t.row}>
                    <td className={t.cell}>
                      <Link href={webHref(b.Href)} title={b.Words} className={link}>
                        {b.Label}
                      </Link>
                      {b.Runtime && <Quiet> runtime {b.Runtime}</Quiet>}
                      {b.Built && <Quiet> · built {b.Built}</Quiet>}
                    </td>
                    <td className={cn(t.cell, "whitespace-nowrap font-mono text-id")}>{b.Kernel || "–"}</td>
                    <td className={cn(t.cell, "whitespace-nowrap")}>{b.Boot || "–"}</td>
                    <td className={t.cell}>
                      {b.Set ? (
                        <>
                          {b.SetHref ? (
                            <Link href={webHref(b.SetHref)} className={link}>
                              {b.Set}
                            </Link>
                          ) : (
                            b.Set
                          )}
                          {b.SetSource === "packages" && <Quiet> (matched by package)</Quiet>}
                        </>
                      ) : (
                        <Quiet>unknown</Quiet>
                      )}
                    </td>
                    <td className={cn(t.cell, "whitespace-nowrap font-mono text-id")}>{b.Latest}</td>
                    <td className={t.cell}>{b.Runs}</td>
                    <td className={t.cell}>{b.Verified}</td>
                    <td className={t.cell}>{b.Models}</td>
                    <td className={cn(t.cell, "text-muted-foreground")}>{b.Tools}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-muted-foreground">No runs on an Omarchy build yet.</p>
          )}
        </div>
      </Card>
    </LabPage>
  );
}

function Findings({ list }: { list: FindingView[] }) {
  return (
    <ul className="grid gap-1">
      {list.map((f, i) => (
        <li key={`${f.FeatureHref}-${f.Model}-${i}`} data-state={f.State}>
          <Tag className={stateColour[f.Badge.State] ?? "text-muted-foreground"}>{f.Badge.Label}</Tag> {f.Model} ({f.Label}):{" "}
          <Link href={webHref(f.FeatureHref)} className={link}>
            {f.FeatureName}
          </Link>
          , {f.Summary}
        </li>
      ))}
    </ul>
  );
}

// The model × feature matrix of the set's Verified runs, each value printed.
function Matrix({ m }: { m: MatrixView }) {
  const features = m.Features ?? [];
  return (
    <div tabIndex={0} className={t.scroll}>
      <table className="border-collapse text-ui">
        <thead>
          <tr>
            <th scope="col" className={cn(t.head, "text-left")}>
              {m.Grouped ? "Mac · stack · latest results" : "Mac · stack / version · build"}
            </th>
            {features.map((f) => (
              <th key={f.ID} scope="col" className={cn(t.head, "px-2 text-center")}>
                <Link href={webHref(f.Href)} title={`${f.Name} (${f.LayerWords})`} className="hover:text-link">
                  {f.Name}
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(m.Groups ?? []).map((g) => (
            <tr key={`${g.Row.Board}-${g.Row.BuildID}`} className={t.row}>
              <th scope="row" className={cn(t.cell, "text-left font-normal")}>
                <Link href={webHref(g.Row.Href)} className={link}>
                  {g.Row.Name}
                </Link>
                <div className="text-caption text-muted-foreground">{g.Row.Meta}</div>
                {g.Row.Build && <div className="text-caption text-muted-foreground">{g.Row.Build}</div>}
              </th>
              {(g.Row.Cells ?? []).map((c) => (
                <td
                  key={c.Feature}
                  title={c.Title}
                  data-state={c.State}
                  className={cn("border border-heat-gap px-3 py-2 text-center font-mono text-data", stateColour[c.State] ?? "text-muted-foreground")}
                >
                  {c.Link ? (
                    <Link href={webHref(c.Link)} aria-label={c.Title}>
                      {c.Glyph}
                    </Link>
                  ) : (
                    <>
                      <span aria-hidden="true">{c.Glyph}</span>
                      <span className="sr-only">{c.Title}</span>
                    </>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A run's build as labd's pages say it: the image release, the build, its
// set page, runtime, the set matched by its omarchy package, and the rest.
function BuildSummary({ b }: { b: BuildView | null }) {
  if (!b) return <Quiet>–</Quiet>;
  const parts: ReactNode[] = [];
  if (b.Release) parts.push(<span title="The image release this Mac was installed from">image {b.Release}</span>);
  parts.push(
    <Link href={webHref(b.Href)} title={b.Words} className={link}>
      {b.Label}
    </Link>,
  );
  if (b.SetPage)
    parts.push(
      <Link href={webHref(b.SetPage)} className={link}>
        set page
      </Link>,
    );
  if (b.Runtime) parts.push(`runtime ${b.Runtime}`);
  if (b.MatchedSet)
    parts.push(
      <span title="matched by its omarchy package">
        set{" "}
        {b.SetHref ? (
          <Link href={webHref(b.SetHref)} className={link}>
            {b.MatchedSet}
          </Link>
        ) : (
          b.MatchedSet
        )}
      </span>,
    );
  for (const extra of b.Extras ?? []) parts.push(extra);
  return (
    <span>
      {parts.map((part, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {part}
        </span>
      ))}
    </span>
  );
}

function Runs({ runs }: { runs: RunView[] }) {
  if (!runs.length) return <p className="text-muted-foreground">No run yet.</p>;
  return (
    <div tabIndex={0} className={t.scroll}>
      <table className={t.table}>
        <thead>
          <tr>
            {["Uploaded", "Mac", "Stack / version", "Build", "Kernel", "Results", "Run", "Mac handle"].map((h) => (
              <th key={h} className={t.head}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.PublicID} id={`report-${r.PublicID}`} className={t.row}>
              <td className={cn(t.cell, "whitespace-nowrap font-mono text-id")}>{r.Uploaded}</td>
              <td className={t.cell}>
                <Link href={webHref(r.Href)} className={link}>
                  {r.Model}
                </Link>
              </td>
              <td className={t.cell}>{r.Label}</td>
              <td className={t.cell}>
                <BuildSummary b={r.Build} />
              </td>
              <td className={cn(t.cell, "font-mono text-id text-muted-foreground")}>{r.Kernel}</td>
              <td className={cn(t.cell, "whitespace-nowrap")}>
                <span className="text-result-passed">{r.Counts.Pass} pass</span>{" "}
                <span className="text-result-failed">{r.Counts.Fail} fail</span>
                {r.Counts.Gap > 0 && <Quiet> {r.Counts.Gap} gap</Quiet>} <Quiet>{r.Counts.Skip} skip</Quiet>
              </td>
              <td className={t.cell}>
                <Tag className={r.Verified ? "text-chart-1" : "text-muted-foreground"}>{r.Verified ? "verified" : "community"}</Tag>
              </td>
              <td className={t.cell}>
                {r.Mac && (
                  <span>
                    {r.Mac.handle && `@${r.Mac.handle} `}
                    <Quiet>{r.Mac.words}</Quiet>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Panel({ title, children, description }: { title: string; children: ReactNode; description?: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <div className="mt-4 grid gap-3">{children}</div>
    </Card>
  );
}

// One candidate set: how it stands by its Verified runs, what they found per
// model and feature, and every run on it.
export function CandidateView({ page: p }: { page: CandidatePage }) {
  return (
    <LabPage
      crumbs={[{ label: "Candidate sets", href: "/candidates" }]}
      title={`Candidate set ${p.Name}`}
      subtitle={`${p.Runs}, ${p.VerifiedRuns}. Only Verified runs count here; Community runs are listed below.`}
    >
      <Panel title="Result">
        <p id="verdict" data-verdict={p.Verdict} className={verdictColour[p.Verdict] ?? "text-muted-foreground"}>
          {p.Words}
        </p>
        {p.Lab && <p className="text-ink-secondary">{p.Lab}</p>}
        {p.Failures?.length ? <Findings list={p.Failures} /> : null}
        {p.Partials?.length ? (
          <>
            <p className="text-caption text-muted-foreground">Partial (some checks or machines disagree):</p>
            <Findings list={p.Partials} />
          </>
        ) : null}
      </Panel>
      <Panel title="Verified results: model × feature">
        {p.Tested ? (
          <>
            <Matrix m={p.Matrix} />
            <ul aria-label="Colour code" className="flex flex-wrap gap-x-4 gap-y-1 text-caption">
              {(p.Legend.States ?? []).map((s) => (
                <li key={s.State} className={stateColour[s.State] ?? "text-muted-foreground"}>
                  <span className="font-mono">{s.Glyph}</span> <span className="text-ink-body">{s.Words}</span>
                </li>
              ))}
            </ul>
            <p className="text-caption text-muted-foreground">
              <span className="font-mono">{p.Legend.Works}</span> outlined: unconfirmed. Solid once {p.Legend.Agreement} machines
              agree or a Verified run confirms. A square&apos;s details are its title, and are read out with it.
            </p>
          </>
        ) : (
          <p className="text-muted-foreground">No Verified run on this candidate set yet.</p>
        )}
      </Panel>
      <Panel title="Runs">
        <Runs runs={p.Reports ?? []} />
      </Panel>
      {p.Matched?.length ? (
        <Panel
          title="Runs matched by package"
          description="These runs' images don't name a set, but their omarchy package is this set's. They're listed, not counted for the set."
        >
          <Runs runs={p.Matched} />
        </Panel>
      ) : null}
    </LabPage>
  );
}
