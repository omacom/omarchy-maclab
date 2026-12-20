import { fixture, played, type Search } from "@/lib/results/played";
import type { FeaturePage } from "@/lib/results/types";

// One feature with its results per model: GET /api/features/{id}. Not on
// main's contract yet (#174 adds it); shaped as the Go page's data.
export async function load(id: string, search: Search): Promise<FeaturePage | null> {
  const p = await played(search);
  if (!p) return null;
  return (await fixture<FeaturePage>("feature", id)) ?? null;
}
