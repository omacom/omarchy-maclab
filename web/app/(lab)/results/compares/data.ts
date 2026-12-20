import { fixture, played, type Search } from "@/lib/results/played";
import type { ComparesPage } from "@/lib/results/types";

// Every Compare, newest first: GET /api/compares, a Maintainer's; anyone
// else is answered "not found" (null). Not on main's contract yet (#174 adds
// it; main lists jobs at GET /api/jobs); shaped as the Go page's data.
export async function load(search: Search): Promise<ComparesPage | null> {
  const p = await played(search);
  if (!p || p.viewer !== "maintainer") return null;
  return (await fixture<ComparesPage>("compares", p.state === "empty" ? "empty" : "list")) ?? null;
}
