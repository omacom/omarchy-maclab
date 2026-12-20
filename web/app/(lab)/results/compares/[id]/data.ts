import { fixture, played, playedActs, type Search } from "@/lib/results/played";
import type { ComparePage } from "@/lib/results/types";

// A Compare: GET /api/compares/{id} answers a published one to anyone and
// one not published as not found (#174, not on main's contract yet; shaped
// as the Go page's data). A Maintainer also reads one not yet published,
// with CanPublish: labd gives that today only on the job's page, so the
// fixture plays the answer labd is to give a Maintainer here.
export async function load(id: string, search: Search): Promise<ComparePage | null> {
  const p = await played(search);
  if (!p) return null;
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
