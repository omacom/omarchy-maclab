import Link from "@/components/link";
import type { PerfGapView } from "@/lib/performance/types";
import { perfColour } from "./colours";
import { FigureBar } from "./parts";

// The biggest gaps under macOS, worst first, as labd lists them; the rows
// with no build after them.
export function Gaps({ gaps, more, title, empty, id = "gaps" }: { gaps: PerfGapView[]; more: number; title: string; empty: string; id?: string }) {
  return (
    <section aria-labelledby={`${id}-title`} className="lab-panel grid content-start gap-4 [--panel-bg:var(--panel-utilisation)]">
      <h2 id={`${id}-title`} className="text-panel font-medium">
        {title}
      </h2>
      {gaps.length === 0 ? (
        <p className="text-muted-foreground">{empty}</p>
      ) : (
        <ol className="grid gap-3">
          {gaps.map((g, i) => (
            <li key={i} className="grid gap-1 border-t border-rule-grid pt-3 first:border-0 first:pt-0">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-caption text-ink-secondary">{g.Category}</span>
                <span className="text-ink-body">{g.Name}</span>
                {g.API ? <span className="text-caption text-result-partial">{g.API}</span> : null}
              </div>
              <div className="flex flex-wrap items-center gap-x-3">
                {g.Reason ? (
                  <span className="text-result-failed">{g.Reason}</span>
                ) : (
                  <>
                    <FigureBar f={g.Figure} />
                    <span className={`font-mono text-data ${perfColour(g.Figure.Colour).text}`}>{g.Figure.Text}</span>
                    <span className="text-caption text-muted-foreground">{g.Of}</span>
                  </>
                )}
                {g.Trend ? <span className="font-mono text-data text-muted-foreground">{g.Trend}</span> : null}
              </div>
              {g.Where ? (
                <Link href={g.WhereHref} className="text-caption text-link underline underline-offset-2 hover:text-link-hover">
                  {g.Where}
                </Link>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {more > 0 ? <p className="text-caption text-muted-foreground">And {more} more on the Configurations&apos; pages.</p> : null}
    </section>
  );
}
