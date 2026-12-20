"use client";

import { actOnReport } from "@/app/(lab)/results/actions";
import { AskTwice, type Step } from "./ask-twice";

// A Maintainer's Hide or Show, and Delete, of one report: each asked twice.
// Hide and Show the web asks itself; Delete asks with labd's own sentence.
export function ReportActions({ id, hidden }: { id: string; hidden: boolean }) {
  const steps: Step[] = [
    hidden
      ? {
          label: "Show",
          go: "Show it again",
          sentence: "Show this report again on every public page and export",
          act: () => actOnReport(id, "show", false),
        }
      : {
          label: "Hide",
          go: "Hide it",
          sentence: "Hide this report from every public page and export",
          act: () => actOnReport(id, "hide", false),
        },
    { label: "Delete", go: "Delete for good", risky: true, act: (confirm) => actOnReport(id, "delete", confirm) },
  ];
  return <AskTwice steps={steps} name={`report ${id}`} />;
}
