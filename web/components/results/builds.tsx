"use client";

import { type ReactNode, useState } from "react";
import { td } from "./bits";

// A summary row with its builds under it, shown on asking.
export function Builds({ id, count, head, rows }: { id: string; count: number; head: ReactNode; rows: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tbody>
        <tr>{head}</tr>
        {count ? (
          <tr>
            <td colSpan={4} className={`${td} py-1`}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setOpen(!open)}
                className="text-caption text-link underline underline-offset-2 hover:text-link-hover"
              >
                {open ? "Hide" : "Show"} builds ({count})
              </button>
            </td>
          </tr>
        ) : null}
      </tbody>
      <tbody id={id} hidden={!open}>
        {rows}
      </tbody>
    </>
  );
}
