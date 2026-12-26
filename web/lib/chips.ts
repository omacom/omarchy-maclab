// The chip a Mac's description names: "MacBook Pro (14-inch, 2021) · M1 Pro".
// Apple names the MacBook Neo and the Mac Pro without their chips.
export const chipIn = (words: string) =>
  /\b[AM]\d{1,2}(?: (?:Pro|Max|Ultra))?(?![-\w])/.exec(words)?.[0] ?? (words.includes("MacBook Neo") ? "A18 Pro" : words.includes("Mac Pro (2023)") ? "M2 Ultra" : "");

// M1 first, then M2; the A chips after every M, and what names no chip last.
function rank(generation: string): number {
  const [, family, number] = /^([AM])(\d+)$/.exec(generation) ?? [];
  return family ? (family === "A" ? 1000 : 0) + Number(number) : Infinity;
}

// The generation of a chip: M1 of "M1 Pro".
export const generationOf = (chip: string) => chip.split(" ")[0];

// Items under their chip's generation, M1 with its Pro, Max and Ultra: the
// generations in order, each one's items as they came.
export function byChip<T>(items: T[], chipOf: (item: T) => string): [generation: string, items: T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const generation = generationOf(chipOf(item));
    const group = groups.get(generation);
    if (group) group.push(item);
    else groups.set(generation, [item]);
  }
  return [...groups].sort(([a], [b]) => (rank(a) === rank(b) ? a.localeCompare(b) : rank(a) - rank(b)));
}
