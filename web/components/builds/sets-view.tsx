import Link from "@/components/link";
import { LabPage, Quiet, t } from "@/components/lab-page";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import type { PackageSet } from "@/lib/shapes";
import { cn } from "@/lib/utils";
import { whenDay } from "./words";

const link = "text-link underline underline-offset-2 hover:text-link-hover";
const code = "font-mono text-id";

// Package sets, under Builds: every set, read only.
export function SetsView({ sets }: { sets: PackageSet[] }) {
  return (
    <LabPage
      crumbs={[{ label: "Builds", href: "/builds" }]}
      title="Package sets"
      subtitle={
        <>
          Frozen lists of packages, each from the Mac&apos;s repositories, an uploaded file or a build, with every
          file&apos;s sha256. <code className={code}>lab set create</code> and <code className={code}>lab set capture</code>{" "}
          make one; none is ever changed.
        </>
      }
    >
      <Card>
        <CardHeader>
          <CardTitle>Sets ({sets.length})</CardTitle>
        </CardHeader>
        <div tabIndex={0} className={cn(t.scroll, "mt-4")}>
          {sets.length ? (
            <table className={t.table}>
              <thead>
                <tr>
                  <th className={t.head}>Set</th>
                  <th className={t.head}>Packages</th>
                  <th className={t.head}>Captured from</th>
                  <th className={t.head}>Made by</th>
                  <th className={t.head}>When</th>
                </tr>
              </thead>
              <tbody>
                {sets.map((s) => (
                  <tr key={s.name} id={`set-${s.name}`} className={t.row}>
                    <td className={cn(t.cell, "whitespace-nowrap")}>
                      <Link href={`/builds/sets/${encodeURIComponent(s.name)}`} className={link}>
                        {s.name}
                      </Link>
                    </td>
                    <td className={t.cell}>{s.items?.length ?? 0}</td>
                    <td className={t.cell}>{s.captured_from || <Quiet>–</Quiet>}</td>
                    <td className={t.cell}>{s.created_by ? `@${s.created_by}` : <Quiet>–</Quiet>}</td>
                    <td className={cn(t.cell, "whitespace-nowrap font-mono text-id")}>{whenDay(s.created)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-muted-foreground">No package set yet.</p>
          )}
        </div>
      </Card>
    </LabPage>
  );
}

// One package set: each package's source, version and sha256.
export function SetView({ set }: { set: PackageSet }) {
  const items = set.items ?? [];
  return (
    <LabPage
      crumbs={[
        { label: "Builds", href: "/builds" },
        { label: "Package sets", href: "/builds/sets" },
      ]}
      title={set.name}
      subtitle={`Made by ${set.created_by ? `@${set.created_by}` : "the lab"} on ${whenDay(set.created)}${set.captured_from ? `, captured from ${set.captured_from}` : ""}. Frozen: it never changes.`}
    >
      <Card>
        <CardHeader>
          <CardTitle>Packages ({items.length})</CardTitle>
        </CardHeader>
        <div tabIndex={0} className={cn(t.scroll, "mt-4")}>
          <table className={t.table}>
            <thead>
              <tr>
                <th className={t.head}>Package</th>
                <th className={t.head}>Source</th>
                <th className={t.head}>Version</th>
                <th className={t.head}>sha256</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.package} className={t.row}>
                  <td className={t.cell}>{i.package}</td>
                  <td className={t.cell}>
                    {i.source}
                    {i.source === "build" && (
                      <>
                        {" "}
                        <Link href={`/builds/${encodeURIComponent(i.ref)}`} className={cn(link, code)}>
                          {i.ref}
                        </Link>
                      </>
                    )}
                    {i.file && <div className="font-mono text-data text-muted-foreground">{i.file}</div>}
                  </td>
                  <td className={t.cell}>{i.version || <Quiet>–</Quiet>}</td>
                  <td className={cn(t.cell, "break-all")}>
                    {i.sha256 ? <code className={code}>{i.sha256}</code> : <Quiet>from the repositories</Quiet>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </LabPage>
  );
}
