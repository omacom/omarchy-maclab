// The lab's colour code for what a feature does on a Mac
// (internal/reports/state.go), in the design's colours. A colour never
// stands alone: each state has its glyph, and its words beside it or in
// the cell's accessible name. Class names are written out in full so that
// the build finds every utility.

export const stateWords: Record<string, string> = {
  works: "works",
  partial: "partial",
  regression: "regression",
  fails: "doesn't work",
  missing: "expected missing",
  unknown: "unknown hardware",
  "not-applicable": "not on this Mac",
  "not-tested": "not tested",
};

export const stateGlyphs: Record<string, string> = {
  works: "✓",
  partial: "~",
  regression: "✗",
  fails: "!",
  missing: "·",
  unknown: "?",
  "not-applicable": "–",
  "not-tested": "",
};

// The tone of a state: its ink, a solid square's fill, and an outlined
// square's edge.
const tones: Record<string, { ink: string; fill: string; edge: string }> = {
  works: { ink: "text-result-passed", fill: "bg-result-passed/20", edge: "border-result-passed" },
  partial: { ink: "text-result-partial", fill: "bg-result-partial/20", edge: "border-result-partial" },
  regression: { ink: "text-result-failed", fill: "bg-result-failed/25", edge: "border-result-failed" },
  fails: { ink: "text-chart-6", fill: "bg-chart-6/20", edge: "border-chart-6" },
  missing: { ink: "text-chart-3", fill: "bg-chart-3/15", edge: "border-chart-3" },
  unknown: { ink: "text-chart-4", fill: "bg-chart-4/20", edge: "border-chart-4" },
  "not-applicable": { ink: "text-muted-foreground", fill: "", edge: "border-rule-control" },
  "not-tested": { ink: "text-muted-foreground", fill: "", edge: "border-rule-control" },
};

export function tone(state: string) {
  return tones[state] ?? tones["not-tested"];
}

// A result square as labd describes it (CellView, FeatureResult): the state
// it shows, whether it is only a hint until machines agree, hidden by the
// confirmed-only filter, or from Verified runs.
export type Square = { state: string; outlined: boolean; hidden: boolean; verified: boolean };

export function squareOf(cell: { Class: string; State?: string; Verified?: string; Tip: { State: string } }): Square {
  const classes = cell.Class.split(/\s+/);
  const hidden = cell.State === "hidden" || classes.includes("cell-hidden");
  const outlined = cell.State === "unconfirmed" || classes.includes("cell-unconfirmed");
  return {
    state: hidden ? "not-tested" : cell.Tip.State || "not-tested",
    outlined,
    hidden,
    verified: cell.Verified === "tester" || classes.includes("cell-tester"),
  };
}

// A square in words, for a screen reader and the table view.
export function squareWords(square: Square): string {
  if (square.hidden) return "unconfirmed, hidden";
  const words = stateWords[square.state] ?? square.state;
  if (square.outlined) return `${words}, unconfirmed`;
  return square.verified ? `${words}, verified` : words;
}

// The tone of a badge that names a state, a run, a Mac handle's state or a
// job's: ok, bad, warn or quiet.
export function badgeTone(state: string): string {
  switch (state) {
    case "works":
    case "published":
    case "validated":
    case "job-ok":
    case "better":
      return "text-result-passed";
    case "regression":
    case "fails":
    case "hidden":
    case "job-bad":
    case "worse":
      return "text-result-failed";
    case "partial":
    case "job-warn":
      return "text-result-partial";
    case "missing":
      return "text-chart-3";
    case "unknown":
      return "text-chart-4";
    default:
      return "text-muted-foreground";
  }
}

// The words labd keeps for a Mac handle's state (internal/reports), for an
// answer that gives only the state.
export function handleWords(state: string): string {
  switch (state) {
    case "validated":
      return "validated";
    case "not-on-team":
      return "not on M team";
    case "retired":
      return "retired";
    case "none":
      return "no handle";
  }
  return "not validated";
}
