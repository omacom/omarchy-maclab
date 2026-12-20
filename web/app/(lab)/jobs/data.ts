import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState, fixtureViewer } from "@/lib/fixtures";
import type { Job } from "@/lib/jobs/types";
import answers from "@/test/fixtures/jobs/answers.json";
import jobs from "@/test/fixtures/jobs/jobs.json";

// The latest jobs the viewer sees, of one Mac or of all: labd's
// GET /api/jobs?device=. Read from the fixtures until the web's labd client
// (ticket 143) answers it.
export async function load(device = ""): Promise<Answer<Job[]>> {
  const state = await fixtureState();
  if (state === "error") return answerOf(503, () => []);
  const status = answers.list[fixtureViewer()];
  const all = state === "empty" ? [] : (jobs as Job[]);
  return answerOf(status, () => all.filter((j) => !device || j.spec.device === device));
}
