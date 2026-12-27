"use client";

import Link from "@/components/link";
import { Fragment, type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { ChipRow } from "@/components/chip-head";
import { byChip, chipIn } from "@/lib/chips";
import { webHref } from "@/lib/results/href";
import { squareOf, squareWords, tone } from "@/lib/results/states";
import type { CellView, MatrixRowView, MatrixView } from "@/lib/results/types";
import { cn } from "@/lib/utils";
import { SquareMark } from "./square";

export type MatrixLook = "heatmap" | "table";

type Shown = { row: MatrixRowView; key: string; group: number; build: boolean };
type Point = (how: "focus" | "enter" | "leave", r: number, c: number) => void;

// The matrix, one table drawn two ways: as a heatmap, a square a cell with
// the state's glyph and colour, or as a table with each state in words. The
// table is what a screen reader reads either way: every cell carries its
// state in words and its details as its description. From the keyboard the
// arrows move between cells, Home and End to a row's ends; a cell's details
// show under the matrix on focus and on hover.
export function Heatmap({ matrix, look }: { matrix: MatrixView; look: MatrixLook }) {
  const features = matrix.Features ?? [];
  const chips = useMemo(() => byChip(matrix.Groups ?? [], (g) => chipIn(g.Row.Name)), [matrix.Groups]);
  const groups = useMemo(() => chips.flatMap(([, of]) => of), [chips]);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [at, setAt] = useState<[number, number]>([0, 0]);
  // The cell the keyboard was last on and the one the pointer is on: the
  // details show the pointer's while it is on one, else the keyboard's. They
  // are cells by place, read from the matrix as it is now, so a refetch
  // shows its answer and a cell that went shows nothing.
  const [focused, setFocused] = useState<[number, number] | null>(null);
  const [hovered, setHovered] = useState<[number, number] | null>(null);
  const table = useRef<HTMLTableElement>(null);

  const rows = useMemo(() => {
    const out: Shown[] = [];
    groups.forEach((g, i) => {
      out.push({ row: g.Row, key: `g${i}`, group: i, build: false });
      if (open.has(i)) (g.Builds ?? []).forEach((b, j) => out.push({ row: b, key: `g${i}b${j}`, group: i, build: true }));
    });
    return out;
  }, [groups, open]);

  const pick = (where: [number, number] | null) => (where ? rows[where[0]]?.row.Cells?.[where[1]] : undefined);

  const [r0, c0] = at;
  const current: [number, number] = [Math.min(r0, rows.length - 1), Math.min(c0, features.length - 1)];

  const focusCell = (r: number, c: number) => {
    const cell = table.current?.querySelector<HTMLElement>(`[data-cell="${r}:${c}"]`);
    cell?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLTableElement>) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]");
    if (!target) return;
    const [r, c] = target.dataset.cell!.split(":").map(Number);
    const last = features.length - 1;
    const moves: Record<string, [number, number]> = {
      ArrowRight: [r, Math.min(c + 1, last)],
      ArrowLeft: [r, Math.max(c - 1, 0)],
      ArrowDown: [Math.min(r + 1, rows.length - 1), c],
      ArrowUp: [Math.max(r - 1, 0), c],
      Home: e.ctrlKey ? [0, 0] : [r, 0],
      End: e.ctrlKey ? [rows.length - 1, last] : [r, last],
    };
    const to = moves[e.key];
    if (!to) return;
    e.preventDefault();
    setAt(to);
    focusCell(to[0], to[1]);
  };

  const heat = look === "heatmap";
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <div tabIndex={0} className="relative overflow-x-auto sm:scroll-ps-56">
        <table
          ref={table}
          onKeyDown={onKey}
          aria-label="Compatibility matrix"
          data-look={look}
          className="border-separate border-spacing-px text-left text-ui"
        >
          <thead>
            <tr>
              <th scope="col" className="sm:sticky left-0 z-10 min-w-56 bg-(--panel-bg) pr-3 align-bottom text-caption font-normal text-ink-secondary">
                {matrix.Grouped ? "Mac · stack · latest results" : "Mac · stack / version · build"}
              </th>
              {features.map((f) => (
                <th
                  key={f.ID}
                  scope="col"
                  className={cn("align-bottom text-caption font-normal", heat ? "h-40 w-7 p-0" : "min-w-28 px-2")}
                >
                  <Link
                    href={webHref(f.Href)}
                    title={`${f.Name} (${f.LayerWords})`}
                    className={cn(
                      "text-ink-secondary hover:text-link-hover",
                      heat && "inline-block max-xl:max-h-40 truncate [writing-mode:vertical-rl] rotate-180",
                    )}
                  >
                    {f.Name}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g, i) => {
            const [chip, of] = chips.find(([, of]) => of[0] === g) ?? [];
            return (
              <Fragment key={i}>
                {of ? (
                  <tbody>
                    <ChipRow chip={chip!} columns={features.length + 1} />
                  </tbody>
                ) : null}
                <Group
                  index={i}
                  group={g}
                  open={open.has(i)}
                  onToggle={() =>
                    setOpen((was) => {
                      const next = new Set(was);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      return next;
                    })
                  }
                  rows={rows}
                  heat={heat}
                  current={current}
                  onPoint={(how, r, c) => {
                    if (how === "focus") {
                      setAt([r, c]);
                      setFocused([r, c]);
                    } else setHovered(how === "enter" ? [r, c] : null);
                  }}
                />
              </Fragment>
            );
          })}
        </table>
      </div>
      <Details cell={pick(hovered) ?? pick(focused)} />
    </div>
  );
}

function Group({
  index,
  group,
  open,
  onToggle,
  rows,
  heat,
  current,
  onPoint,
}: {
  index: number;
  group: { Row: MatrixRowView; HistoryID: string; Builds: MatrixRowView[] | null };
  open: boolean;
  onToggle: () => void;
  rows: Shown[];
  heat: boolean;
  current: [number, number];
  onPoint: Point;
}) {
  const mine = rows.map((s, r) => ({ ...s, r })).filter((s) => s.group === index);
  const [summary, ...builds] = mine;
  const historyID = group.HistoryID || `builds-${index}`;
  return (
    <>
      <tbody>
        <Row shown={summary} heat={heat} current={current} onPoint={onPoint}>
          {group.Row.ToggleID ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={historyID}
              onClick={onToggle}
              className="justify-self-start text-caption text-link underline underline-offset-2 hover:text-link-hover"
            >
              {open ? "Hide" : "Show"} builds ({group.Row.Builds})
            </button>
          ) : null}
        </Row>
      </tbody>
      {group.Row.ToggleID ? (
        <tbody id={historyID} hidden={!open}>
          {builds.map((b) => (
            <Row key={b.key} shown={b} heat={heat} current={current} onPoint={onPoint} />
          ))}
        </tbody>
      ) : null}
    </>
  );
}

function Row({
  shown,
  heat,
  current,
  onPoint,
  children,
}: {
  shown: Shown & { r: number };
  heat: boolean;
  current: [number, number];
  onPoint: Point;
  children?: ReactNode;
}) {
  const { row, r } = shown;
  return (
    <tr data-board={row.Board} data-stack={row.Stack} data-build={shown.build || undefined}>
      <th scope="row" className={cn("sm:sticky left-0 z-10 bg-(--panel-bg) py-1 pr-3 text-left font-normal", heat && "max-w-56 [overflow-wrap:anywhere]", shown.build && "pl-4")}>
        <span className="grid">
          <Link href={webHref(row.Href)} className="text-link underline underline-offset-2 hover:text-link-hover">
            {row.Name}
          </Link>
          <span className="text-caption text-muted-foreground">{row.Meta}</span>
          {row.Build ? <span className="font-mono text-axis text-muted-foreground">{row.Build}</span> : null}
          {children}
        </span>
      </th>
      {(row.Cells ?? []).map((cell, c) => (
        <Cell
          key={c}
          cell={cell}
          r={r}
          c={c}
          heat={heat}
          tabbable={current[0] === r && current[1] === c}
          onPoint={(how) => onPoint(how, r, c)}
        />
      ))}
    </tr>
  );
}

function Cell({
  cell,
  r,
  c,
  heat,
  tabbable,
  onPoint,
}: {
  cell: CellView;
  r: number;
  c: number;
  heat: boolean;
  tabbable: boolean;
  onPoint: (how: "focus" | "enter" | "leave") => void;
}) {
  const square = squareOf(cell);
  const words = squareWords(square);
  const tipID = `tip-${r}-${c}`;
  const props = {
    "data-cell": `${r}:${c}`,
    "data-state": cell.State,
    tabIndex: tabbable ? 0 : -1,
    "aria-describedby": tipID,
    onFocus: () => onPoint("focus"),
    onMouseEnter: () => onPoint("enter"),
    onMouseLeave: () => onPoint("leave"),
    className: cn("flex items-center gap-2 rounded-none", heat ? "size-7" : "min-h-7 px-1"),
  };
  const inner = (
    <>
      <SquareMark square={square} />
      <span className={heat ? "sr-only" : "text-caption whitespace-nowrap text-ink-body"}>{words}</span>
    </>
  );
  return (
    <td className="p-0 align-middle" data-feature={cell.Feature}>
      {cell.Link ? (
        <Link href={webHref(cell.Link)} {...props}>
          {inner}
        </Link>
      ) : (
        <span {...props}>{inner}</span>
      )}
      <span id={tipID} hidden>
        {details(cell).join(". ")}
      </span>
    </td>
  );
}

// The details of the cell last focused or pointed at. A screen reader has
// them already, as the cell's description.
function Details({ cell }: { cell: CellView | undefined }) {
  const tip = cell?.Tip;
  return (
    <div data-details aria-hidden="true" className="min-h-24 max-w-prose [contain:inline-size] [overflow-wrap:anywhere] rounded-md border border-rule-panel bg-surface-raised px-3 py-2 text-caption">
      {tip ? (
        <div className="grid gap-0.5">
          <span className={tone(tip.State).ink}>
            {tip.Glyph ? `${tip.Glyph} ` : ""}
            {tip.Meaning}
          </span>
          <span>{tip.Confidence}</span>
          {cell.Title ? <span>{cell.Title}</span> : null}
          {tip.Heading ? <span className="font-medium">{tip.Heading}</span> : null}
          {(tip.Lines ?? []).map((line) => (
            <span key={line} className="text-muted-foreground">
              {line}
            </span>
          ))}
        </div>
      ) : (
        <span className="text-muted-foreground">Point at a cell, or move to one with the arrow keys, for its details.</span>
      )}
    </div>
  );
}

// A cell's details in words: what it means, how sure the lab is, how many
// machines found each result, and the lines of its tip.
function details(cell: CellView) {
  const tip = cell.Tip;
  return [tip.Meaning, tip.Confidence, cell.Title, tip.Heading, ...(tip.Lines ?? [])].filter(Boolean);
}
