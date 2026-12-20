// A Mac keeps its colour in every view (docs/design/DESIGN.md): one of the
// six series, chosen by its name alone, so that no list's order or filter
// moves it. Each entry is written out in full for the build to find.

export const macColours = [
  { stroke: "stroke-chart-1", bg: "bg-chart-1", text: "text-chart-1", variable: "var(--chart-1)" },
  { stroke: "stroke-chart-2", bg: "bg-chart-2", text: "text-chart-2", variable: "var(--chart-2)" },
  { stroke: "stroke-chart-3", bg: "bg-chart-3", text: "text-chart-3", variable: "var(--chart-3)" },
  { stroke: "stroke-chart-4", bg: "bg-chart-4", text: "text-chart-4", variable: "var(--chart-4)" },
  { stroke: "stroke-chart-5", bg: "bg-chart-5", text: "text-chart-5", variable: "var(--chart-5)" },
  { stroke: "stroke-chart-6", bg: "bg-chart-6", text: "text-chart-6", variable: "var(--chart-6)" },
] as const;

// macColour is the series of the Mac called name: FNV-1a over its name.
export function macColour(name: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return macColours[h % macColours.length];
}
