import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge, LabLink, Layer, PageHead, Quiet, RunLinks, Scroll, Section, table, td, th } from "@/components/results/bits";
import { Exports } from "@/components/results/filter-bar";
import { load } from "./data";

export const metadata: Metadata = { title: "Aurora feature support · Omarchy Mac Lab" };

export default async function AuroraPage({ searchParams }: PageProps<"/results/aurora">) {
  const page = await load(await searchParams);
  if (!page) notFound();
  return (
    <>
      <PageHead title="Aurora feature support">
        What the Aurora kernel (<a href={page.SourceURL} className="text-link underline underline-offset-2 hover:text-link-hover">omacom/linux</a>) supports on each Apple Silicon chip generation, from Verified runs on it, next to what the
        feature catalogue expects.
      </PageHead>

      {page.Empty ? (
        <Section id="none" title="No Verified runs yet">
          <p className="text-muted-foreground">
            No Verified run on the Aurora kernel has been uploaded yet. Community runs show on the{" "}
            <LabLink href="/matrix">matrix</LabLink>; this table counts Verified runs only.
          </p>
        </Section>
      ) : null}

      {(page.Chips ?? []).map((chip) => (
        <Section
          key={chip.Key}
          id={`chip-${chip.Key}`}
          title={chip.Name}
          description={chip.Line}
        >
          <Scroll label={chip.Name}>
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Feature</th>
                  <th className={th}>On Aurora</th>
                  <th className={th}>Expected in Aurora</th>
                  <th className={th}>Asahi</th>
                  <th className={th}>Sources</th>
                </tr>
              </thead>
              <tbody>
                {chip.Rows?.map((cell) => (
                  <tr key={cell.Feature} data-feature={cell.Feature} data-state={cell.State}>
                    <td className={td}>
                      <LabLink href={cell.FeatureHref}>{cell.FeatureName}</LabLink> <Layer layer={cell.Layer} />
                    </td>
                    <td className={td} title={cell.Title}>
                      <Badge state={cell.Badge.State}>{cell.Badge.Label}</Badge>
                      {cell.Tested ? <Quiet> {cell.Machines}</Quiet> : null}
                    </td>
                    <td className={td}>{cell.Aurora.Words}</td>
                    <td className={td}>{cell.Asahi.Words}</td>
                    <td className={td}>
                      {cell.Tested ? <><RunLinks runs={cell.Runs} /> <Quiet>({cell.Versions})</Quiet></> : <Quiet>–</Quiet>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        </Section>
      ))}

      {page.Untested ? (
        <Section id="untested-chips" title="Not yet verified">
          <p className="text-muted-foreground">
            No Verified run on Aurora yet on {page.Untested}. The{" "}
            <LabLink href="/features">feature pages</LabLink> show what the catalogue expects there.
          </p>
        </Section>
      ) : null}

      <Section id="sources" title="Sources">
        <ul className="grid gap-2 text-article">
          <li>
            On Aurora: Verified runs (from a Mac signed in as a member of the Omarchy M team) on the{" "}
            <code className="font-mono text-id">{page.Package}</code> kernel. Each machine counts once, with its latest run that
            tested the feature; machines that disagree make it partial. Each row links the runs behind it and the Aurora versions they ran.
          </li>
          <li>
            Expected in Aurora:{" "}
            <a href={page.SourceURL} className="text-link underline underline-offset-2 hover:text-link-hover">
              {page.SourceTitle}
            </a>
            , feature catalogue v{page.Version}. {page.Note}
          </li>
          <li>
            As data: <Exports links={[{ Name: "aurora.json", Href: "/api/v1/aurora.json" }]} /> (CC0-1.0).
          </li>
        </ul>
      </Section>
    </>
  );
}
