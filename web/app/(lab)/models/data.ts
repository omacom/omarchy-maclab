import { callLabd } from "@/lib/labd/client";
import { read } from "@/lib/results/read";
import { fixture, fixturesOn, played, type Search } from "@/lib/results/played";
import type { ModelsPage } from "@/lib/results/types";

export async function load(search: Search) {
  if (fixturesOn()) {
    const p = await played(search);
    if (!p) return null;
    const page = await fixture<ModelsPage>("models", p.state === "empty" ? "empty" : "default");
    return page ? { ...page, signedIn: p.viewer !== "signed-out" } : null;
  }
  return read("/models", async (viewer, from) => {
    const answer = await callLabd(viewer, "GET /api/models", {}, from);
    return answer.ok ? { ...answer, data: { ...answer.data, signedIn: viewer.signedIn } } : answer;
  });
}
