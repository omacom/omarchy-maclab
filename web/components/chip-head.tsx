export const chipWords = (chip: string) => chip || "Other Macs";

// A chip's section of a table: its title, then its Macs in a box of their own
// (globals.css). It comes first in their tbody or, where each Mac has a
// tbody, in one of its own before them.
export function ChipRow({ chip, columns, level = 3 }: { chip: string; columns: number; level?: 2 | 3 }) {
  return (
    <tr data-chip-head>
      <th scope="rowgroup" colSpan={columns} className="pt-6 pb-2 text-left font-normal">
        {/* HTML allows no h2 or h3 inside a th. */}
        <span role="heading" aria-level={level} className="sticky left-0 inline-block text-panel font-medium text-ink-primary">
          {chipWords(chip)}
        </span>
      </th>
    </tr>
  );
}

// The same over a chip's Macs in a list or a set of cards.
export function ChipHeading({ chip, as: As = "h3" }: { chip: string; as?: "h2" | "h3" }) {
  return <As className="text-panel font-medium text-ink-primary">{chipWords(chip)}</As>;
}
