import Link from "@/components/link";
import type * as React from "react";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { webHref } from "@/lib/results/href";
import { badgeTone } from "@/lib/results/states";
import type { BuildView, Counts, IssueView, MacHandle, RunLinksView } from "@/lib/results/types";
import { cn } from "@/lib/utils";

// The small pieces every Results page is made of.

export function PageHead({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <h1 className="text-page-title">{title}</h1>
      {children ? <p className="text-ink-secondary">{children}</p> : null}
    </div>
  );
}

export function Section({
  id,
  title,
  description,
  children,
  className,
}: {
  id?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const heading = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={heading} className="min-w-0">
      <Card className={cn("grid gap-4", className)}>
        <CardHeader>
          <CardTitle id={heading}>{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
        {children}
      </Card>
    </section>
  );
}

// A link to a page of the lab, given as labd gives it.
export function LabLink({ href, className, ...props }: Omit<React.ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link href={webHref(href)} className={cn("text-link underline underline-offset-2 hover:text-link-hover", className)} {...props} />;
}

export function Quiet({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("text-muted-foreground", className)}>{children}</span>;
}

export function None({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

// A table the width of its panel that scrolls on its own when it is wider.
export function Scroll({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    // A region that scrolls is reachable from the keyboard. Its name is the
    // table's, apart from the section's around it.
    <div className="relative overflow-x-auto" tabIndex={0} role={label ? "region" : undefined} aria-label={label ? `${label} table` : undefined}>
      {children}
    </div>
  );
}

export const table = "w-full border-collapse text-left text-ui";
export const th = "h-10 border-b px-3 text-caption font-normal whitespace-nowrap text-ink-secondary first:pl-0";
export const td = "border-b border-rule-grid px-3 py-2 align-top first:pl-0";

export function Badge({ state, children }: { state: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center rounded-sm border border-rule-control px-1.5 text-caption", badgeTone(state))}>
      {children}
    </span>
  );
}

export function Layer({ layer }: { layer: string }) {
  return <span className="font-mono text-axis text-ink-secondary">{layer}</span>;
}

const verifiedTitle =
  "A Verified run: its Mac was signed in as a member of the Omarchy M team when it was uploaded. Verified runs colour the matrix on their own.";
const communityTitle =
  "A Community run. It shows here right away, and counts toward the matrix once another machine agrees or a Verified run confirms.";

export function RunBadge({ verified, long }: { verified: boolean; long?: boolean }) {
  return verified ? (
    <span title={verifiedTitle}>
      <Badge state="works">{long ? "Verified run" : "verified"}</Badge>
    </span>
  ) : (
    <span title={communityTitle}>
      <Badge state="">{long ? "Community run" : "community"}</Badge>
    </span>
  );
}

export function ResultCounts({ counts }: { counts: Counts }) {
  return (
    <span className="font-mono text-data whitespace-nowrap">
      <span className="text-result-passed">{counts.Pass} pass</span>{" "}
      <span className="text-result-failed">{counts.Fail} fail</span>
      {counts.Gap ? (
        <>
          {" "}
          <span
            className="text-chart-3"
            title="Failures the feature catalogue expects on this Mac: not yet supported, or no such hardware"
          >
            {counts.Gap} gap
          </span>
        </>
      ) : null}{" "}
      <span className="text-muted-foreground">{counts.Skip} skip</span>
    </span>
  );
}

export function BuildSummary({ build }: { build: BuildView | null }) {
  if (!build) return <Quiet>–</Quiet>;
  return (
    <span className="text-caption">
      {build.Release ? <span title="The image release this Mac was installed from">image {build.Release} · </span> : null}
      <LabLink href={build.Href} title={build.Words} className="font-mono text-id">
        {build.Label}
      </LabLink>
      {build.SetPage ? (
        <>
          {" · "}
          <LabLink href={build.SetPage}>set page</LabLink>
        </>
      ) : null}
      {build.Runtime ? ` · runtime ${build.Runtime}` : null}
      {build.MatchedSet ? (
        <span title="matched by its omarchy package">
          {" · set "}
          {build.SetHref ? <LabLink href={build.SetHref}>{build.MatchedSet}</LabLink> : build.MatchedSet}
        </span>
      ) : null}
      {(build.Extras ?? []).map((extra) => ` · ${extra}`)}
    </span>
  );
}

export function RunLinks({ runs }: { runs: RunLinksView }) {
  const links = runs.Links ?? [];
  return (
    <span className="inline-flex flex-wrap gap-x-2">
      {links.map((link) => (
        <LabLink key={link.Href} href={link.Href} title={link.Title || undefined} className="font-mono text-id">
          {link.Name}
        </LabLink>
      ))}
      {runs.More ? <Quiet>+{runs.More}</Quiet> : null}
    </span>
  );
}

export function IssueLink({ issue }: { issue: IssueView | null }) {
  if (!issue) return null;
  return (
    <a
      className="text-link underline underline-offset-2 hover:text-link-hover"
      href={issue.URL}
      target="_blank"
      rel="noopener noreferrer"
      title={issue.Title}
    >
      open issue on {issue.Repo}
    </a>
  );
}

// An expected state from the feature catalogue: "upstream 6.2", "–".
export function Expected({ words, className }: { words: string; className: string }) {
  const yes = /\bexpected-yes\b/.test(className);
  const no = /\bexpected-no\b/.test(className);
  return <span className={yes ? "text-ink-body" : no ? "text-muted-foreground" : "text-ink-secondary"}>{words}</span>;
}

// A Mac's handle with its state, an icon and the state in words, for
// everyone (spec "Mac handles"). A Mac with no handle shows the
// not-validated icon.
export function MacHandleView({ mac }: { mac: MacHandle | null }) {
  if (!mac) return null;
  return (
    <span className="inline-flex items-center gap-1 text-caption" data-handle-state={mac.state}>
      <HandleIcon state={mac.state} />
      {mac.handle ? <span className={mac.state === "retired" ? "text-muted-foreground" : "text-ink-body"}>@{mac.handle}</span> : null}
      <span className={badgeTone(mac.state)}>{mac.words}</span>
    </span>
  );
}

function HandleIcon({ state }: { state: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0 fill-none stroke-current stroke-[1.5]", badgeTone(state))}
    >
      {state === "validated" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M5.2 8.3l1.9 1.9 3.8-4.2" />
        </>
      ) : state === "not-on-team" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M5.2 8h5.6" />
        </>
      ) : state === "retired" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M3.6 12.4l8.8-8.8" />
        </>
      ) : (
        <>
          <circle cx="8" cy="8" r="6.25" strokeDasharray="2.2 1.9" />
          <path d="M8 4.9v3.8M8 11.1v.1" />
        </>
      )}
    </svg>
  );
}

