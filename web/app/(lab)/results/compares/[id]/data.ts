import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { fixture, played, playedActs, type Search } from "@/lib/results/played";
import type { ComparePage } from "@/lib/results/types";

export async function load(id: string, search: Search): Promise<ComparePage | null> {
  const p = await played(search);
  if (!p) return read(`/results/compares/${encodeURIComponent(id)}`, (viewer, from) =>
    callLabd(viewer, "GET /api/compares/{id}", { params: { id } }, from));
  const page = await fixture<ComparePage>("compare", id);
  if (!page?.C) return null;
  const c = { ...page.C };
  if (!c.Published && playedActs.published.has(id)) {
    c.Published = "just now";
    c.CanPublish = false;
  }
  if (!c.Published && p.viewer !== "maintainer") return null;
  if (p.viewer !== "maintainer") c.CanPublish = false;
  return { ...page, C: c };
}
