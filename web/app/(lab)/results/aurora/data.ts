import { fixture, played, type Search } from "@/lib/results/played";
import type { AuroraExport } from "@/lib/results/types";

// The Aurora feature-support table per chip generation: GET
// /api/v1/aurora.json, on main's contract.
export async function load(search: Search): Promise<AuroraExport | null> {
  const p = await played(search);
  if (!p) return null;
  return (await fixture<AuroraExport>("aurora", p.state === "empty" ? "empty" : "default")) ?? null;
}
