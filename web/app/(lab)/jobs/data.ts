import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState } from "@/lib/fixtures";
import type { Job } from "@/lib/jobs/types";
import { jobsOf } from "./fixtures";

// The latest jobs the viewer may read, of one Mac or of all: labd's
// GET /api/jobs?device=. Read from the fixtures until the web's labd client
// (ticket 143) answers it.
export async function load(device = ""): Promise<Answer<Job[]>> {
  const state = await fixtureState();
  if (state === "error") return answerOf(503, () => []);
  const { status, jobs } = await jobsOf();
  const all = state === "empty" ? [] : jobs;
  return answerOf(status, () => all.filter((j) => !device || j.spec.device === device));
}
