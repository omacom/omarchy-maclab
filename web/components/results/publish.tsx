"use client";

import { publishCompare } from "@/app/(lab)/results/actions";
import { AskTwice } from "./ask-twice";

// Publish a Compare: asked twice, since a published Compare is public at its
// own address for good.
export function Publish({ id }: { id: string }) {
  return (
    <AskTwice
      name={`Compare ${id}`}
      steps={[
        {
          label: "Publish",
          go: "Publish it",
          sentence: "Publish this Compare, for anyone to read at its own address",
          act: () => publishCompare(id),
        },
      ]}
    />
  );
}
