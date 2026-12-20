// labd's colour of a figure against macOS (spec section 22), in the
// design's colours. The figure is always printed beside it.
const perfColours: Record<string, { fill: string; text: string }> = {
  green: { fill: "fill-result-passed", text: "text-result-passed" },
  grey: { fill: "fill-bar-fill", text: "text-ink-body" },
  yellow: { fill: "fill-result-partial", text: "text-result-partial" },
  orange: { fill: "fill-chart-6", text: "text-chart-6" },
  red: { fill: "fill-result-failed", text: "text-result-failed" },
  none: { fill: "fill-bar-track", text: "text-muted-foreground" },
};

export function perfColour(word: string) {
  return perfColours[word] ?? perfColours.none;
}
