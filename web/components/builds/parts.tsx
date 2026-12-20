import { Quiet, Tag } from "@/components/lab-page";
import { cn } from "@/lib/utils";
import type { Asked } from "./words";

// A build's state, in its word, in the colour of how it went.
const stateColour: Record<string, string> = {
  running: "text-status-running",
  done: "text-result-passed",
  failed: "text-result-failed",
};

export function BuildState({ state, doing }: { state: string; doing?: string }) {
  return (
    <span className="whitespace-nowrap">
      <Tag className={cn(stateColour[state] ?? "text-muted-foreground")}>{state}</Tag>
      {doing && <Quiet className="ml-2">{doing}</Quiet>}
    </span>
  );
}

export function AskedBy({ asked }: { asked: Asked }) {
  if (asked.by)
    return (
      <span className="whitespace-nowrap">
        @{asked.by}
        {asked.team && <Tag className="ml-2 text-chart-1">M team</Tag>}
      </span>
    );
  return <Quiet>{asked.lab ? "the lab" : "not recorded"}</Quiet>;
}
