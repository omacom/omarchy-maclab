import { fixture, played, playedActs, type Search } from "@/lib/results/played";
import type { ComparesPage } from "@/lib/results/types";

// Every Compare, newest first: GET /api/compares, a Maintainer's; anyone
// else is answered "not found" (null). Not on main's contract yet (#174 adds
// it; main lists jobs at GET /api/jobs); shaped as the Go page's data.
export async function load(search: Search): Promise<ComparesPage | null> {
  const p = await played(search);
  if (!p || p.viewer !== "maintainer") return null;
  const page = await fixture<ComparesPage>("compares", p.state === "empty" ? "empty" : "list");
  if (!page) return null;
  // A Compare a played Maintainer published shows so here too.
  const Compares = (page.Compares ?? []).map((c) => (!c.Published && playedActs.published.has(c.ID) ? { ...c, Published: "just now", Href: `/compares/${c.ID}` } : c));
  return { ...page, Compares };
}
