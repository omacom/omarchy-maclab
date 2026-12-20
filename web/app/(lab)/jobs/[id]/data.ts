import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState, fixtureViewer } from "@/lib/fixtures";
import type { Job, JobActs } from "@/lib/jobs/types";
import answers from "@/test/fixtures/jobs/answers.json";
import jobs from "@/test/fixtures/jobs/jobs.json";

export type JobPage = { job: Job; acts: JobActs };

type Reply = { status: number; acts?: JobActs };

// One job, as labd answers the viewer (GET /api/jobs/{id}), and what they
// may do to it. Read from the fixtures until the web's labd client
// (ticket 143) answers it; what they may do has no route yet (see JobActs).
export async function load(id: string): Promise<Answer<JobPage>> {
  if ((await fixtureState()) === "error") return answerOf(503, () => null as never);
  const byId: Record<string, Reply> = answers.job[fixtureViewer()];
  const job = (jobs as Job[]).find((j) => j.id === id);
  const reply = byId[id] ?? byId["*"];
  return answerOf(job ? reply.status : 404, () => ({ job: job!, acts: reply.acts ?? { cancel: false, retry: false } }));
}
