import { fixture, played, type Search } from "@/lib/results/played";
import type { MatrixPage } from "@/lib/results/types";

// The compatibility matrix as its page shows it: GET /api/matrix with the
// address's filters and group. Not on main's contract yet (#174 adds it);
// main has GET /api/v1/matrix.json, the export, which gives no tooltip,
// filter options or build history. Null is labd's "not found".
export async function load(search: Search): Promise<MatrixPage | null> {
  const p = await played(search);
  if (!p) return null;
  return (await fixture<MatrixPage>("matrix", p.state === "empty" ? "empty" : "default")) ?? null;
}
