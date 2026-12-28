import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { fixture, played, playedActs, type Search } from "@/lib/results/played";
import type { ComparesPage } from "@/lib/results/types";

export async function load(search: Search): Promise<ComparesPage | null> {
  const p = await played(search);
  if (!p) return read("/results/compares", (viewer, from) =>
    callLabd(viewer, "GET /api/compares", {}, from));
  if (p.viewer !== "maintainer") return null;
  const page = await fixture<ComparesPage>("compares", p.state === "empty" ? "empty" : "list");
  if (!page) return null;
  // A Compare a played Maintainer published shows so here too.
  const Compares = (page.Compares ?? []).map((c) => (!c.Published && playedActs.published.has(c.ID) ? { ...c, Published: "just now", Href: `/compares/${c.ID}` } : c));
  return { ...page, Compares };
}
