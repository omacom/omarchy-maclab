import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { LabLink, None, PageHead, Quiet, Section, table, td, th } from "@/components/results/bits";
import { FilterBar } from "@/components/results/filter-bar";
import { Legend, SquareMark, Tip } from "@/components/results/square";
import { webHref } from "@/lib/results/href";
import { squareOf, squareWords } from "@/lib/results/states";
import { load } from "./data";

export const metadata: Metadata = { title: "Features · Omarchy Mac Lab" };

export default async function FeaturesPage({ searchParams }: PageProps<"/results/features">) {
  const page = await load(await searchParams);
  if (!page) notFound();
  return (
    <>
      <PageHead title="Features">
        Feature catalogue v{page.Version}: what each feature is expected to do per chip, in three layers.
      </PageHead>
      <FilterBar bar={page.Bar} />
      {page.NoneMatches ? <None>No reports match these filters yet.</None> : null}
      {(page.Layers ?? []).map((layer) => (
        <Section key={layer.Layer} id={`layer-${layer.Layer}`} title={layer.Title}>
          <table className={table}>
            <thead>
              <tr>
                <th className={th}>Feature</th>
                <th className={th}>Checks</th>
                <th className={th}>Tested on</th>
              </tr>
            </thead>
            <tbody>
              {(layer.Features ?? []).map((f) => (
                <tr key={f.ID} id={`feature-${f.ID}`}>
                  <td className={td}>
                    <LabLink href={f.Href}>{f.Name}</LabLink>
                  </td>
                  <td className={td}>
                    <Quiet className="font-mono text-id">{f.Checks}</Quiet>
                  </td>
                  <td className={td}>
                    {f.Results?.length ? (
                      <ul className="flex flex-wrap gap-1">
                        {f.Results.map((r, i) => {
                          const square = squareOf(r);
                          const id = `f-${f.ID}-${i}`;
                          return (
                            <li key={`${r.Board}-${r.BuildID}`} className="group relative" data-board={r.Board}>
                              <Link href={webHref(r.Href)} aria-describedby={`${id}-tip`} className="inline-flex">
                                <SquareMark square={square} />
                                <span className="sr-only">
                                  {r.Details} ({squareWords(square)})
                                </span>
                              </Link>
                              <Tip id={`${id}-tip`} tip={r.Tip} />
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <Quiet>–</Quiet>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      ))}
      <Legend legend={page.Legend} />
    </>
  );
}
