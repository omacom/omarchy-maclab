import { callLabd } from "@/lib/labd/client";
import { filters, read } from "@/lib/results/read";
import { fixture, played, type Search } from "@/lib/results/played";
import type { FeaturesPage } from "@/lib/results/types";

export async function load(search: Search): Promise<FeaturesPage | null> {
  const p = await played(search);
  if (!p) return read("/results/features", (viewer, from) =>
    callLabd(viewer, "GET /api/features", { query: filters(search, ["model", "build"]) }, from));
  return (await fixture<FeaturesPage>("features", p.state === "empty" ? "empty" : "default")) ?? null;
}
