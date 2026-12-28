import Link from "@/components/link";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// A page of the Lab address: where it sits, its title, what it is, and its
// panels. The shell (ticket 150) gives the bar above it.
export function LabPage({
  title,
  crumbs,
  subtitle,
  children,
}: {
  title: ReactNode;
  crumbs?: { label: string; href: string }[];
  subtitle?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto grid max-w-6xl content-start gap-6 px-(--shell-gutter) pt-(--page-top) pb-16">
      <div className="grid gap-1">
        {crumbs && (
          <nav aria-label="Breadcrumb" className="text-caption text-muted-foreground">
            {crumbs.map((c) => (
              <span key={c.href}>
                <Link href={c.href} className="hover:text-ink-primary">
                  {c.label}
                </Link>{" "}
                /{" "}
              </span>
            ))}
          </nav>
        )}
        <h1 className="text-page-title">{title}</h1>
        {subtitle && <p className="text-ink-secondary">{subtitle}</p>}
      </div>
      {children}
    </main>
  );
}

// What labd said in place of the page: that it is not answering, in its words.
export function Unanswered({ sentence }: { sentence: string }) {
  return (
    <Card>
      <p role="alert" className="text-ink-body">
        {sentence}
      </p>
    </Card>
  );
}

// A panel while labd is asked.
export function Loading({ title }: { title: string }) {
  return (
    <LabPage title={title}>
      <Card aria-busy="true">
        <p role="status" className="text-muted-foreground">
          Asking the lab…
        </p>
        <div className="mt-4 grid gap-2" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-4 animate-pulse rounded-md bg-surface-raised" />
          ))}
        </div>
      </Card>
    </LabPage>
  );
}

// Tables: a semantic table on the panel, 6% rules between rows.
export const t = {
  table: "w-full border-collapse text-left text-ui",
  head: "h-10 pr-4 text-caption font-medium text-ink-secondary",
  row: "border-t border-rule-grid",
  cell: "py-2 pr-4 align-top",
  scroll: "-mx-1 overflow-x-auto px-1",
};

export function Quiet({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-muted-foreground", className)}>{children}</span>;
}

// A word for a state or a kind, framed: its word is always written out.
export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-md border border-input px-1.5 text-caption whitespace-nowrap",
        className,
      )}
    >
      {children}
    </span>
  );
}

// The record of who did what, newest first.
export function Record({ lines }: { lines: { when: string; line: string }[] | null }) {
  if (!lines?.length) return <p className="text-muted-foreground">Nothing recorded.</p>;
  return (
    <ol className="grid gap-1">
      {lines.map((l, i) => (
        <li key={`${l.when}-${i}`} className="text-caption">
          <span className="font-mono text-data text-muted-foreground">{l.when}</span> <span className="text-ink-body">{l.line}</span>
        </li>
      ))}
    </ol>
  );
}
