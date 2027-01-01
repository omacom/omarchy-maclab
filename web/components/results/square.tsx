import Link from "@/components/link";
import type * as React from "react";
import { webHref } from "@/lib/results/href";
import { type Square, squareOf, squareWords, stateWords, tone } from "@/lib/results/states";
import type { CellView, LegendView, TipView } from "@/lib/results/types";
import { cn } from "@/lib/utils";

// A result square: the state's glyph in its colour, solid once machines
// agree or a Verified run confirms, outlined while it is only a hint. Matrix
// cells stay square.
export function SquareMark({ square, size = "size-7" }: { square: Square; size?: string }) {
  const t = tone(square.state);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-none border font-mono text-data",
        size,
        square.glyph === "Pass" && "w-auto px-1 text-caption",
        t.ink,
        square.outlined || square.hidden
          ? cn("border-dashed bg-transparent", t.edge)
          : t.fill
            ? cn("border-transparent", t.fill)
            : t.edge,
        square.verified && !square.outlined ? "shadow-[inset_0_0_0_1px_var(--rule-essential)]" : "",
      )}
    >
      {square.glyph}
    </span>
  );
}

// The tooltip of a square: what its colour means, in that colour, how sure
// it is, then where it is from.
export function Tip({ id, tip, summary, className }: { id: string; tip: TipView; summary?: string; className?: string }) {
  return (
    <span
      id={id}
      role="tooltip"
      className={cn(
        "pointer-events-none absolute top-full left-0 z-20 mt-1 hidden w-72 rounded-md border border-rule-control bg-popover px-3 py-2 text-left text-caption whitespace-normal text-popover-foreground shadow-float",
        "group-hover:grid group-focus-within:grid",
        className,
      )}
    >
      <span className={tone(tip.State).ink}>
        {tip.Glyph ? `${tip.Glyph} ` : ""}
        {tip.Meaning}
      </span>
      <span>{tip.Confidence}</span>
      {summary ? <span>{summary}</span> : null}
      {tip.Heading ? <span className="font-medium">{tip.Heading}</span> : null}
      {(tip.Lines ?? []).map((line) => (
        <span key={line} className="text-muted-foreground">
          {line}
        </span>
      ))}
    </span>
  );
}

// A result as a page shows it outside the heatmap: the square, its tooltip
// on hover and focus, a link to its run where it has one, and its words for
// a screen reader.
export function Result({
  cell,
  id,
  label,
}: {
  cell: Pick<CellView, "Glyph" | "Class" | "State" | "Verified" | "Tip" | "Link"> & Partial<Pick<CellView, "Title">>;
  id: string;
  label?: string;
}) {
  const square = squareOf(cell);
  const words = label ?? squareWords(square);
  const inner: React.ReactNode = (
    <>
      <SquareMark square={square} />
      <span className="sr-only">{words}</span>
    </>
  );
  return (
    <span className="group relative inline-flex">
      {cell.Link ? (
        <Link href={webHref(cell.Link)} aria-describedby={`${id}-tip`} className="inline-flex">
          {inner}
        </Link>
      ) : (
        // With no run to open, the square still takes the keyboard, so that
        // its details show on focus as on hover.
        <span tabIndex={0} aria-describedby={`${id}-tip`} className="inline-flex">
          {inner}
        </span>
      )}
      <Tip id={`${id}-tip`} tip={cell.Tip} summary={cell.Title} />
    </span>
  );
}

// The colour code under a table of results.
export function Legend({ legend }: { legend: LegendView }) {
  return (
    <div className="grid gap-2">
      <ul aria-label="Colour code" className="flex flex-wrap gap-x-4 gap-y-2 text-caption">
        {(legend.States ?? []).map((s) => (
          <li key={s.State} className="flex items-center gap-2">
            <SquareMark square={{ glyph: s.Glyph, state: s.State, outlined: false, hidden: false, verified: false }} size="size-5" />
            {s.Words || stateWords[s.State]}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <SquareMark square={{ glyph: legend.Works, state: "works", outlined: true, hidden: false, verified: false }} size="size-5" />
          outlined: unconfirmed
        </li>
      </ul>
      <p className="text-caption text-muted-foreground">
        Solid once {legend.Agreement} machines agree or a Verified run confirms. Hover or focus a square for details.
      </p>
    </div>
  );
}
