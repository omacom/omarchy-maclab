// A Mac's state as labd words it (internal/server/page_macs.go, macState),
// shown in the design's words and colour (docs/design/DESIGN.md, "States and
// words"). labd's class says the colour; where an answer carries no class
// (a Volunteer's card), the words do. A state the design does not name keeps
// labd's words, quiet, behind a hollow dot.

export type StateLook = { words: string; dot: string; quiet: boolean };

const hollow = "border border-ink-quiet";

// labd's words for a state the design names otherwise.
const designWords: Record<string, string> = { Free: "Idle", "Not seen": "Offline", "Left the lab": "Left" };

const classOfWords: Record<string, string> = {
  "Needs hands": "hands",
  Recovering: "recovering",
  "Running a job": "running",
  "Needs baseline": "baseline",
  Paused: "paused",
  "Outside its window": "paused",
  Leased: "ready",
  Free: "ready",
  "Not seen": "offline",
  "Left the lab": "left",
};

// stateClass is labd's class of a state: given, or told by its words.
export const stateClass = (words: string, cls?: string) => cls || classOfWords[words] || "";

export function stateLook(words: string, cls?: string): StateLook {
  const c = stateClass(words, cls);
  const shown = designWords[words] ?? words;
  switch (c) {
    case "hands":
      return { words: shown, dot: "bg-status-needs-hands", quiet: false };
    case "recovering":
      return { words: shown, dot: "bg-status-recovering", quiet: false };
    case "running":
      return { words: shown, dot: "bg-status-leased", quiet: false };
    case "ready":
      return { words: shown, dot: words === "Free" ? "bg-status-idle" : "bg-status-leased", quiet: false };
    case "macos":
      return { words: shown, dot: "bg-teal-400", quiet: false };
    case "switching":
      return { words: shown, dot: "bg-amber-400 motion-safe:animate-pulse", quiet: false };
    case "offline":
    case "left":
      return { words: shown, dot: "", quiet: true };
    default:
      return { words: shown, dot: hollow, quiet: true };
  }
}
