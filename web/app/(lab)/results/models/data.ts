import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { fixture, played, type Search } from "@/lib/results/played";
import type { ModelsPage } from "@/lib/results/types";

export async function load(search: Search): Promise<ModelsPage | null> {
  const p = await played(search);
  if (!p) return read("/results/models", (viewer, from) =>
    callLabd(viewer, "GET /api/models", {}, from));
  return (await fixture<ModelsPage>("models", p.state === "empty" ? "empty" : "default")) ?? null;
}
