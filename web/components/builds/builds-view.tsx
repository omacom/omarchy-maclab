import Link from "@/components/link";
import { LabPage, Quiet, t } from "@/components/lab-page";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import type { Build } from "@/lib/shapes";
import { cn } from "@/lib/utils";
import { AskedBy, BuildState } from "./parts";
import { rowOf } from "./words";

const link = "text-link underline underline-offset-2 hover:text-link-hover";

// Builds, for Maintainers: the kernel and package builds of the lab's
// Builder, and who asked for each.
export function BuildsView({ builds }: { builds: Build[] }) {
  const rows = builds.map(rowOf);
  return (
    <LabPage
      title="Builds"
      subtitle={
        <>
          Kernel and package builds on the lab&apos;s Builder, one at a time, and who asked for each.{" "}
          <Link href="/builds/sets" className={link}>
            Package sets
          </Link>{" "}
          list packages to boot together.
        </>
      }
    >
      <Card>
        <CardHeader>
          <CardTitle>Builds ({rows.length})</CardTitle>
        </CardHeader>
        <div tabIndex={0} className={cn(t.scroll, "mt-4")}>
          {rows.length ? (
            <table className={t.table}>
              <thead>
                <tr>
                  <th className={t.head}>Build</th>
                  <th className={t.head}>What</th>
                  <th className={t.head}>Config of</th>
                  <th className={t.head}>Asked by</th>
                  <th className={t.head}>State</th>
                  <th className={t.head}>When</th>
                  <th className={t.head}>Took</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} id={`build-${r.id}`} className={t.row}>
                    <td className={cn(t.cell, "whitespace-nowrap")}>
                      <Link href={`/builds/${encodeURIComponent(r.id)}`} className={cn(link, "font-mono text-id")}>
                        {r.id}
                      </Link>
                    </td>
                    <td className={t.cell}>
                      {r.what}
                      {r.source && <div className="font-mono text-data text-muted-foreground">{r.source}</div>}
                    </td>
                    <td className={t.cell}>{r.for || <Quiet>–</Quiet>}</td>
                    <td className={t.cell}>
                      <AskedBy asked={r.asked} />
                    </td>
                    <td className={t.cell}>
                      <BuildState state={r.state} doing={r.doing} />
                    </td>
                    <td className={cn(t.cell, "whitespace-nowrap font-mono text-id")}>{r.when}</td>
                    <td className={cn(t.cell, "whitespace-nowrap font-mono text-id")}>{r.took || <Quiet>–</Quiet>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-muted-foreground">
              Nothing has been built yet. <code className="font-mono text-id">lab build</code> asks for one; so does a job
              whose kernel is a GitHub address.
            </p>
          )}
        </div>
      </Card>
    </LabPage>
  );
}
