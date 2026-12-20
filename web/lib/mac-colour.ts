// A Mac keeps its colour in every view (docs/design/DESIGN.md): the lab's
// Macs the series DESIGN.md gives them, any other one of the six by its name
// alone, so that no list's order or filter moves it. Each entry is written
// out in full for the build to find.

export const macColours = [
  { stroke: "stroke-chart-1", bg: "bg-chart-1", text: "text-chart-1", variable: "var(--chart-1)" },
  { stroke: "stroke-chart-2", bg: "bg-chart-2", text: "text-chart-2", variable: "var(--chart-2)" },
  { stroke: "stroke-chart-3", bg: "bg-chart-3", text: "text-chart-3", variable: "var(--chart-3)" },
  { stroke: "stroke-chart-4", bg: "bg-chart-4", text: "text-chart-4", variable: "var(--chart-4)" },
  { stroke: "stroke-chart-5", bg: "bg-chart-5", text: "text-chart-5", variable: "var(--chart-5)" },
  { stroke: "stroke-chart-6", bg: "bg-chart-6", text: "text-chart-6", variable: "var(--chart-6)" },
] as const;

const named: Record<string, number> = { "m1-pro": 0, "m2-max": 1, "m2-air": 2, "m1-mini": 3, "m3-pro": 4, "m4-max": 5 };

// macColour is the series of the Mac called name: DESIGN.md's, or FNV-1a
// over its name.
export function macColour(name: string) {
  if (name in named) return macColours[named[name]];
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return macColours[h % macColours.length];
}
