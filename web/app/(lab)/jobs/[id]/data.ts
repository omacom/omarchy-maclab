import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState } from "@/lib/fixtures";
import type { Job, JobActs } from "@/lib/jobs/types";
import { jobOf } from "../fixtures";

export type JobPage = { job: Job; acts: JobActs };

// One job, as labd answers the viewer (GET /api/jobs/{id}), and what they
// may do to it. Read from the fixtures until the web's labd client
// (ticket 143) answers it; what they may do has no route yet (see JobActs).
export async function load(id: string): Promise<Answer<JobPage>> {
  if ((await fixtureState()) === "error") return answerOf(503, () => null as never);
  const r = await jobOf(id);
  return answerOf(r.status, () => ({ job: r.job!, acts: r.acts }));
}
