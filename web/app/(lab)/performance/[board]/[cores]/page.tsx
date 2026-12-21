import { webHref } from "@/lib/results/href";
import { withBase } from "@/lib/base-path";
import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { LiveRefresh } from "@/components/live-refresh";
import { ConfigChart } from "@/components/performance/config-chart";
import { Gaps } from "@/components/performance/gaps";
import { MatchedTable } from "@/components/performance/matched-table";
import { MetricTable } from "@/components/performance/metric-table";
import { PerfLegend } from "@/components/performance/parts";
import { PerfPickers } from "@/components/performance/pickers";
import { Tiles } from "@/components/performance/tiles";
import { NotAnswered, SignInFirst } from "@/components/refused";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { askQuery, readAsk } from "@/lib/performance/ask";
import { configKey, rowKey } from "@/lib/performance/shape";
import { load } from "./data";

export async function generateMetadata({ params }: PageProps<"/performance/[board]/[cores]">): Promise<Metadata> {
  const { board, cores } = await params;
  return { title: `${board} ${cores} performance · Omarchy Mac Lab` };
}

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-caption text-ink-secondary">{term}</dt>
      <dd className="text-ink-body">{children}</dd>
    </>
  );
}

// One Configuration against macOS, Release by Release, for anyone. It names
// no Mac: kinds, counts, SSD sizes and macOS versions only.
export default async function ConfigurationPage({ params, searchParams }: PageProps<"/performance/[board]/[cores]">) {
  const { board, cores } = await params;
  const ask = readAsk(await searchParams);
  const answer = await load(board, cores, ask);
  if (answer.kind === "not-found") notFound();
  if (answer.kind === "sign-in") return <SignInFirst />;
  const path = `/performance/${board}/${cores}`;
  if (answer.kind === "error") {
    return (
      <main className="mx-auto grid max-w-7xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
        <LiveRefresh kinds={["job"]} />
        <h1 className="text-page-title">Performance</h1>
        <NotAnswered sentence={answer.sentence} />
      </main>
    );
  }
  const { page, exports } = answer.data;
  const key = `${board}/${cores}`;
  const current = exports.find((e) => e.release?.kernel === page.Release?.kernel);
  const config = current?.configurations?.find((c) => configKey(c) === key);
  const headline = config?.headline ?? null;
  const metrics = headline?.metrics ?? [];
  const metric = metrics.some((m) => rowKey(m) === ask.metric) ? ask.metric : metrics[0] ? rowKey(metrics[0]) : "";
  const toggle = page.OlderHref || page.FewerHref;
  const toggleQuery = new URLSearchParams(toggle?.split("?")[1]);
  if (ask.metric) toggleQuery.set("metric", ask.metric);
  const back = `/performance${askQuery({ ...ask, older: false, metric: "" })}`;
  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <LiveRefresh kinds={["job"]} />
      <div className="grid gap-1">
        <nav aria-label="Breadcrumb" className="text-caption text-muted-foreground">
          <Link href={back} className="text-link underline underline-offset-2 hover:text-link-hover">
            Performance
          </Link>{" "}
          /
        </nav>
        <h1 className="text-page-title">{page.Name}</h1>
        <p className="text-ink-secondary">
          {page.Cores} · {page.Chip} ·{" "}
          <Link href={webHref(page.ModelHref)} className="text-link underline underline-offset-2 hover:text-link-hover">
            the model&apos;s page
          </Link>
        </p>
      </div>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
        <Fact term="Macs">
          {page.Kinds}
          {page.VolunteerHeadline ? <span className="text-muted-foreground"> · figures from Volunteers&apos; Macs</span> : null}
        </Fact>
        {page.SSD ? <Fact term="SSD">{page.SSD}</Fact> : null}
        {page.Comparison ? (
          <Fact term="macOS">
            {page.Comparison.Version} ({page.Comparison.Build}), measured {page.Comparison.Measured}, {page.Comparison.Macs}
          </Fact>
        ) : null}
        {(page.Older ?? []).map((o) => (
          <Fact key={o.Build} term="Older macOS">
            {o.Version} ({o.Build}), {o.Macs}: {o.Note}
          </Fact>
        ))}
      </dl>
      <PerfPickers
        key={`${ask.set}|${page.Release?.kernel}|${ask.volunteers}`}
        picker={page.Picker}
        path={path}
        keep={{ ...(metric && { metric }), ...(page.Picker.Older && { older: "1" }) }}
      />
      {headline && page.Release ? (
        <>
          <Tiles headline={headline} exports={exports} configuration={key} />
          <div className="grid gap-4 lg:grid-cols-(--performance-top)">
            <ConfigChart exports={exports} configuration={key} categories={(headline.categories ?? []).map((c) => c.name)} />
            <MetricTable
              exports={exports}
              configKey={key}
              metrics={metrics}
              metric={metric}
              ask={{ ...ask, older: page.Picker.Older, metric }}
              path={path}
              api={page.Sections?.flatMap((s) => s.Lines ?? []).find((l) => l.Key === metric)?.API ?? ""}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-(--performance-bottom)">
            <Gaps
              id="config-gaps"
              title="Biggest gaps"
              gaps={page.Gaps ?? []}
              more={page.MoreGaps}
              empty={`No row is beyond its tolerance under macOS on ${page.Release.kernel}.`}
            />
            <MatchedTable headline={headline} volunteers={config?.volunteers} release={page.Release.kernel} sections={page.Sections ?? []} />
          </div>
        </>
      ) : (
        <div className="lab-panel grid gap-1">
          <p className="text-panel font-medium">Not measured on this Release</p>
          <p className="text-ink-secondary">
            {page.Comparison ? "Its Macs have no figures on this Release yet." : "Its Macs wait for their macOS result."}
          </p>
        </div>
      )}
      <PerfLegend />
      {page.Added?.length ? (
        <section aria-labelledby="added-title" className="grid gap-2">
          <h2 id="added-title" className="text-panel font-medium">With packages the lab added</h2>
          <p className="text-caption text-muted-foreground">These measurements are separate from the Release’s figures.</p>
          <Table className="text-ui">
            <TableHeader>
              <TableRow>
                {["Benchmark", "Release", "Added", "Omarchy", "macOS", "Of macOS", "Macs"].map(label => (
                  <TableHead scope="col" key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.Added.map((line, i) => (
                <TableRow key={i}>
                  <TableHead scope="row" className="font-normal">
                    {line.Name}
                    <span className="block text-caption text-muted-foreground">{line.Unit}</span>
                    {line.APIDiffers && <span className="block text-caption">{line.APIDiffers}</span>}
                  </TableHead>
                  {[line.Release, line.Adds, line.Omarchy, line.MacOS, line.Ratio].map((text, j) => (
                    <TableCell key={j} className="font-mono text-data">{text}</TableCell>
                  ))}
                  <TableCell>{line.Macs} {line.Macs === 1 ? "Mac" : "Macs"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ) : null}
      {toggle ? (
        <Link className="text-link underline underline-offset-2 hover:text-link-hover"
          href={path + (toggleQuery.size ? "?" + toggleQuery : "")}>
          {page.OlderHref ? "Show older" : "Show fewer"}
        </Link>
      ) : null}
      {page.Stacks?.length && page.Packages?.length ? (
        <section aria-labelledby="stacks-title" className="grid gap-2">
          <h2 id="stacks-title" className="text-panel font-medium">
            Stacks
          </h2>
          <p className="text-caption text-muted-foreground">What each Release&apos;s Macs booted.</p>
          <Table className="text-ui">
            <TableHeader>
              <TableRow className="border-rule-grid hover:bg-transparent">
                <TableHead scope="col" className="text-ink-secondary">
                  Release
                </TableHead>
                {page.Packages.map((p) => (
                  <TableHead key={p} scope="col" className="font-mono text-id text-ink-secondary">
                    {p}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.Stacks.map((s) => (
                <TableRow key={s.Kernel} className="border-rule-grid hover:bg-transparent">
                  <TableHead scope="row" className="font-mono text-id font-normal text-ink-body">
                    {s.Kernel}
                  </TableHead>
                  {(s.Versions ?? []).map((v, i) => (
                    <TableCell key={i} className="font-mono text-data">
                      {v}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ) : null}
      {page.OmarchyOnly?.length ? (
        <section aria-labelledby="only-title" className="grid gap-2">
          <h2 id="only-title" className="text-panel font-medium">
            Omarchy only
          </h2>
          <Table className="text-ui">
            <TableHeader>
              <TableRow className="border-rule-grid hover:bg-transparent">
                <TableHead scope="col" className="text-ink-secondary">
                  Benchmark
                </TableHead>
                {(page.Stacks ?? []).map((s) => (
                  <TableHead key={s.Kernel} scope="col" className="font-mono text-id text-ink-secondary">
                    {s.Kernel}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.OmarchyOnly.map((line) => (
                <TableRow key={line.Name} className="border-rule-grid hover:bg-transparent">
                  <TableHead scope="row" className="font-normal">
                    <span className="text-ink-body">{line.Name}</span>
                    <span className="block text-caption text-muted-foreground">{line.Unit}</span>
                  </TableHead>
                  {(line.Cells ?? []).map((c, i) => (
                    <TableCell key={i} className="font-mono text-data">
                      {c.Value}
                      {c.Change ? <span className="block text-muted-foreground">{c.Change}</span> : null}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ) : null}
      <p className="text-caption text-muted-foreground">
        <a href={withBase(`/relay${page.DataHref}`)} className="text-link underline underline-offset-2 hover:text-link-hover">
          performance.json
        </a>{" "}
        (CC0).
      </p>
    </main>
  );
}
