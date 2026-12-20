import { fixture, played, type Search } from "@/lib/results/played";
import type { ModelPage } from "@/lib/results/types";

// One model with its results: GET /api/models/{board}. Not on main's
// contract yet (#174 adds it); shaped as the Go page's data.
export async function load(board: string, search: Search): Promise<ModelPage | null> {
  const p = await played(search);
  if (!p) return null;
  return (await fixture<ModelPage>("model", board)) ?? null;
}
