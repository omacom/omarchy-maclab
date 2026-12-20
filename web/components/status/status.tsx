import type { StatusView } from "@/app/(lab)/status/data";
import { DarkNotice } from "@/components/dark/dark-notice";
import { RefreshWhileVisible } from "@/components/live/refresh";
import { Refused } from "@/components/live/refused";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// A part's state, beside its words: bad in the failed colour, one not watched
// or not set up quiet behind a hollow dot.
const dot: Record<string, string> = {
  ok: "bg-status-idle",
  bad: "bg-destructive",
  none: "border border-ink-quiet",
};
const words: Record<string, string> = {
  ok: "text-ink-body",
  bad: "text-destructive",
  none: "text-muted-foreground",
};

// /status, for anyone: the lab's parts as labd last saw them. It carries
// states and times only, as labd's own page does.
export function StatusShown({ view }: { view: StatusView }) {
  return (
    <>
      <h1 className="text-page-title">Status</h1>
      {view.kind === "dark" ? (
        <DarkNotice />
      ) : view.kind === "refused" ? (
        <Refused sentence={view.sentence} />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>The lab&apos;s parts</CardTitle>
            <CardDescription>
              {view.status.looked ? `Looked at ${view.status.looked}. ` : "The lab has just started and has not looked yet. "}
              The lab looks once a minute; times are Brisbane&apos;s.
            </CardDescription>
          </CardHeader>
          {(view.status.parts ?? []).length > 0 && (
            <CardContent>
              <dl className="grid grid-cols-[max-content_1fr] gap-x-6">
                {(view.status.parts ?? []).map((part) => (
                  <div key={part.name} className="col-span-2 grid grid-cols-subgrid border-t border-rule-grid py-2 text-ui">
                    <dt className="text-ink-secondary">{part.name}</dt>
                    <dd data-state={part.state} className={cn("flex items-baseline gap-2", words[part.state] ?? words.ok)}>
                      <span
                        aria-hidden="true"
                        className={cn("size-(--dot-size) shrink-0 self-center rounded-full", dot[part.state] ?? dot.ok)}
                      />
                      {part.text}
                    </dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          )}
        </Card>
      )}
      {view.kind !== "dark" && <RefreshWhileVisible />}
    </>
  );
}
