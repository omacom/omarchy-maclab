import { callLabd } from "@/lib/labd/client";
import { filters, read } from "@/lib/results/read";
import { fixture, played, type Search } from "@/lib/results/played";
import type { FeaturePage } from "@/lib/results/types";

export async function load(id: string, search: Search): Promise<FeaturePage | null> {
  const p = await played(search);
  if (!p) return read(`/results/features/${encodeURIComponent(id)}`, (viewer, from) =>
    callLabd(viewer, "GET /api/features/{id}", { params: { id }, query: filters(search, ["model", "build"]) }, from));
  return (await fixture<FeaturePage>("feature", id)) ?? null;
}
