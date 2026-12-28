import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { IssueLink, LabLink, Layer, None, PageHead, Quiet, RunLinks, Scroll, Section, table, td, th } from "@/components/results/bits";
import type { CatalogueGapsView } from "@/lib/results/types";
import { load } from "./data";

export const metadata: Metadata = { title: "Kernel gaps · Omarchy Mac Lab" };

const issueHead = <th className={th}>
  <span className="sr-only">Issue</span>
</th>;

// The kernel gaps: what to work on next. A Maintainer's answer carries a
// prefilled issue for each; anyone else's carries none, and the column goes.
export default async function GapsPage({ searchParams }: PageProps<"/results/gaps">) {
  const page = await load(await searchParams);
  if (!page) notFound();
  const issues = page.Issues;
  return (
    <>
      <PageHead title="Kernel gaps">
        What to work on next: features Asahi supports that Aurora lacks, and what real Macs found missing or unclaimed.
      </PageHead>

      <Section
        id="regressions"
        title="Regressions"
        description="Features that stopped working: the newest run on that model and stack fails where an earlier Verified run on the same model and stack found it working."
      >
        {page.Regressions?.length ? (
          <Scroll label="Regressions">
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Feature</th>
                  <th className={th}>Mac</th>
                  <th className={th}>Stack</th>
                  <th className={th}>Last verified pass</th>
                  <th className={th}>Runs with it</th>
                  {issues ? issueHead : null}
                </tr>
              </thead>
              <tbody>
                {page.Regressions.map((r) => (
                  <tr key={`${r.Feature}-${r.Board}-${r.Stack}`}>
                    <td className={td}>
                      <LabLink href={r.FeatureHref}>{r.FeatureName}</LabLink> <Layer layer={r.Layer} />
                    </td>
                    <td className={td}>
                      <LabLink href={r.BoardHref}>{r.Model}</LabLink>
                    </td>
                    <td className={td}>{r.On}</td>
                    <td className={td}>
                      <LabLink href={r.PassHref}>{r.PassWords}</LabLink>
                    </td>
                    <td className={td}>
                      <RunLinks runs={r.Runs} />
                    </td>
                    {issues ? (
                      <td className={td}>
                        <IssueLink issue={r.Issue} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <None>None open.</None>
        )}
      </Section>

      <Section id="reported" title="Found on real Macs">
        {(page.Reported ?? []).map((group) => (
          <div key={group.Outcome} className="grid gap-2">
            <h3 id={`reported-${group.Outcome}`} className="text-ui font-medium">
              {group.Title}
            </h3>
            {group.Gaps?.length ? (
              <Scroll label={group.Title}>
                <table className={table}>
                  <thead>
                    <tr>
                      <th className={th}>Feature</th>
                      <th className={th}>Chip</th>
                      <th className={th}>Macs</th>
                      <th className={th}>Reports</th>
                      {issues ? issueHead : null}
                    </tr>
                  </thead>
                  <tbody>
                    {group.Gaps.map((g) => (
                      <tr key={`${g.Feature}-${g.Chip}-${g.SoC}`}>
                        <td className={td}>
                          <LabLink href={g.FeatureHref}>{g.FeatureName}</LabLink>
                        </td>
                        <td className={td}>
                          {g.Chip} <Quiet>({g.SoC})</Quiet>
                        </td>
                        <td className={td}>{g.Models}</td>
                        <td className={td}>
                          <RunLinks runs={g.Runs} />
                        </td>
                        {issues ? (
                          <td className={td}>
                            <IssueLink issue={g.Issue} />
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            ) : (
              <None>None reported.</None>
            )}
          </div>
        ))}
      </Section>

      <Section
        id="unclaimed-hardware"
        title="Hardware no driver claims"
        description="Enabled device-tree nodes whose device no driver claimed, from the reports' hardware inventory. Unknown hardware is what the feature catalogue doesn't know yet."
      >
        {page.Unclaimed?.length ? (
          <Scroll label="Hardware no driver claims">
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Hardware</th>
                  <th className={th}>What it is</th>
                  <th className={th}>Chip</th>
                  <th className={th}>Macs</th>
                  <th className={th}>Machines</th>
                  <th className={th}>Reports</th>
                  {issues ? issueHead : null}
                </tr>
              </thead>
              <tbody>
                {page.Unclaimed.map((u) => (
                  <tr key={`${u.Compatible}-${u.Chips}`}>
                    <td className={td}>
                      <code className="font-mono text-id">{u.Compatible}</code>
                    </td>
                    <td className={td}>
                      {u.FeatureHref ? (
                        <>
                          <LabLink href={u.FeatureHref}>{u.FeatureName}</LabLink>:{" "}
                        </>
                      ) : null}
                      {u.What}
                    </td>
                    <td className={td}>{u.Chips}</td>
                    <td className={td}>{u.Models}</td>
                    <td className={`${td} font-mono text-data`}>{u.Machines}</td>
                    <td className={td}>
                      <RunLinks runs={u.Runs} />
                    </td>
                    {issues ? (
                      <td className={td}>
                        <IssueLink issue={u.Issue} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        ) : (
          <None>None reported.</None>
        )}
      </Section>

      <Section id="missing-in-aurora" title="Asahi has it, Aurora doesn't">
        {page.Missing.Gaps?.length ? (
          <CatalogueGaps gaps={page.Missing} label="Asahi has it, Aurora doesn't" />
        ) : (
          <None>The catalogue lists nothing Asahi supports that Aurora is known to lack.</None>
        )}
      </Section>

      <Section
        id="unverified-in-aurora"
        title="Asahi has it, not verified in Aurora"
        description="Asahi supports these on the chips listed; Aurora hasn't been qualified on them yet."
      >
        {page.Unverified.Gaps?.length ? (
          <CatalogueGaps gaps={page.Unverified} label="Asahi has it, not verified in Aurora" />
        ) : (
          <None>None.</None>
        )}
      </Section>
    </>
  );
}

function CatalogueGaps({ gaps, label }: { gaps: CatalogueGapsView; label: string }) {
  return (
    <Scroll label={label}>
      <table className={table}>
        <thead>
          <tr>
            <th className={th}>Feature</th>
            <th className={th}>Layer</th>
            <th className={th}>Chips</th>
            {gaps.Issues ? issueHead : null}
          </tr>
        </thead>
        <tbody>
          {(gaps.Gaps ?? []).map((g) => (
            <tr key={g.Feature}>
              <td className={td}>
                <LabLink href={g.Href}>{g.Name}</LabLink>
              </td>
              <td className={td}>
                <Layer layer={g.Layer} />
              </td>
              <td className={td}>{g.Chips}</td>
              {gaps.Issues ? (
                <td className={td}>
                  <IssueLink issue={g.Issue} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}
