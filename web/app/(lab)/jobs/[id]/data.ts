import { callLabd } from "@/lib/labd/client";
import { connected, pageData, reading } from "@/lib/fleet/read";
import { type Answer, answerOf } from "@/lib/answer";
import { fixturesOn, fixtureState } from "@/lib/fixtures";
import type { Job, JobActs } from "@/lib/jobs/types";
import { jobOf } from "../fixtures";

export type JobPage = { job: Job; acts: JobActs; start?: number; next?: number };

export async function load(id: string): Promise<Answer<JobPage>> {
  if (!fixturesOn()) {
    if (!connected()) return { kind: "not-found" };
    const back = "/jobs/" + encodeURIComponent(id);
    const { viewer, from } = await reading(back);
    const got = await pageData(await callLabd(viewer, "GET /api/jobs/{id}/view", { params: { id } }, from), viewer, back);
    if (got.kind !== "ok") return got;
    const { job, acts, start, next } = got.data;
    return job ? { kind: "ok", data: { job, acts, start, next } } : { kind: "not-found" };
  }
  if ((await fixtureState()) === "error") return answerOf(503, () => null as never);
  const r = await jobOf(id);
  return answerOf(r.status, () => ({ job: r.job!, acts: r.acts }));
}
