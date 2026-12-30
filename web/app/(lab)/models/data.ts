import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { fixture, fixturesOn, played, type Search } from "@/lib/results/played";
import type { ModelsPage } from "@/lib/results/types";

export async function load(search: Search): Promise<ModelsPage | null> {
  if (fixturesOn()) {
    const p = await played(search);
    return (await fixture<ModelsPage>("models", p?.state === "empty" ? "empty" : "default")) ?? null;
  }
  return read("/models", (viewer, from) => callLabd(viewer, "GET /api/models", {}, from));
}
