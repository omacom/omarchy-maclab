import { fixture, played, type Search } from "@/lib/results/played";
import type { ModelsPage } from "@/lib/results/types";

// Every Apple Silicon Mac and how far it is brought up: GET /api/models.
// Not on main's contract yet (#174 adds it); shaped as the Go page's data.
export async function load(search: Search): Promise<ModelsPage | null> {
  const p = await played(search);
  if (!p) return null;
  return (await fixture<ModelsPage>("models", p.state === "empty" ? "empty" : "default")) ?? null;
}
