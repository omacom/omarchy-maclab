import type { Schemas } from "@/lib/labd/contract";

type Counts = Pick<Schemas["ModelRun"], "CPUCores" | "GPUCores" | "CPUSource" | "GPUSource" | "CoreConflict">;

const origins: Record<string, string> = {
  report: "reported",
  "kernel-log": "boot log",
  "frequency-scaling": "frequency check",
  fleet: "fleet record",
  catalogue: "inferred from catalogue",
};

// The two counts on an older run can have different sources.
export function coreSummary(run: Counts) {
  const { CPUCores: cpu, GPUCores: gpu, CPUSource: cs, GPUSource: gs } = run;
  const source = (s?: string) => s && origins[s] ? ` (${origins[s]})` : "";
  const detail = cpu && gpu && cs === gs
    ? `${cpu} CPU · ${gpu} GPU${source(cs)}`
    : [cpu && `${cpu} CPU${source(cs)}`, gpu && `${gpu} GPU${source(gs)}`].filter(Boolean).join(" · ");
  return run.CoreConflict ? `${detail} · Conflicting evidence` : detail;
}
