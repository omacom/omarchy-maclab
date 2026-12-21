import { callLabd } from "@/lib/labd/client";
import { filters, read } from "@/lib/results/read";
import { fixturesOn, fixture, played, type Search } from "@/lib/results/played";
import type { MatrixPage } from "@/lib/results/types";

export async function load(search: Search): Promise<MatrixPage | null> {
  if (fixturesOn()) {
    const p = await played(search);
    return (await fixture<MatrixPage>("matrix", p?.state === "empty" ? "empty" : "default")) ?? null;
  }
  return read("/results", (viewer, from) =>
    callLabd(viewer, "GET /api/matrix", { query: filters(search, ["group", "build", "set", "release", "kernel", "stack", "model", "gen", "chip", "soc", "runs", "tool", "from", "to", "confirmed", "layer", "state"]) }, from));
}
