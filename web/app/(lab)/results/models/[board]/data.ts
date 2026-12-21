import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { fixture, played, type Search } from "@/lib/results/played";
import type { ModelPage } from "@/lib/results/types";

export async function load(board: string, search: Search): Promise<ModelPage | null> {
  const p = await played(search);
  if (!p) return read(`/results/models/${encodeURIComponent(board)}`, (viewer, from) =>
    callLabd(viewer, "GET /api/models/{board}", { params: { board } }, from));
  return (await fixture<ModelPage>("model", board)) ?? null;
}
