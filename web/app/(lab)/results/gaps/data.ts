import { fixture, played, type Search } from "@/lib/results/played";
import type { GapsPage } from "@/lib/results/types";

// The kernel gaps: GET /api/gaps. Not on main's contract yet (#174 adds
// it); shaped as the Go page's data, where a Maintainer's answer carries the
// prefilled issue links and anyone else's none.
export async function load(search: Search): Promise<GapsPage | null> {
  const p = await played(search);
  if (!p) return null;
  const name = p.state === "empty" ? "empty" : p.viewer === "maintainer" ? "maintainer" : "default";
  return (await fixture<GapsPage>("gaps", name)) ?? null;
}
