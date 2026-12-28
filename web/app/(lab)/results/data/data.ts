import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { fixture, played, type Search } from "@/lib/results/played";
import type { DataPage } from "@/lib/results/types";

export async function load(search: Search): Promise<DataPage | null> {
  const p = await played(search);
  if (!p) return read("/results/data", (viewer, from) =>
    callLabd(viewer, "GET /api/data", {}, from));
  return (await fixture<DataPage>("data", "default")) ?? null;
}
