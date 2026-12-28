import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { fixture, played, type Search } from "@/lib/results/played";
import type { GapsPage } from "@/lib/results/types";

export async function load(search: Search): Promise<GapsPage | null> {
  const p = await played(search);
  if (!p) return read("/results/gaps", (viewer, from) =>
    callLabd(viewer, "GET /api/gaps", {}, from));
  const name = p.state === "empty" ? "empty" : p.viewer === "maintainer" ? "maintainer" : "default";
  return (await fixture<GapsPage>("gaps", name)) ?? null;
}
