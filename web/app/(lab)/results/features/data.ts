import { fixture, played, type Search } from "@/lib/results/played";
import type { FeaturesPage } from "@/lib/results/types";

// The feature catalogue with each feature's results: GET /api/features with
// the address's model and build. Not on main's contract yet (#174 adds it);
// shaped as the Go page's data.
export async function load(search: Search): Promise<FeaturesPage | null> {
  const p = await played(search);
  if (!p) return null;
  return (await fixture<FeaturesPage>("features", p.state === "empty" ? "empty" : "default")) ?? null;
}
