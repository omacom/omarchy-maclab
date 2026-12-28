import { callLabd } from "@/lib/labd/client";
import { connected, pageData, reading } from "@/lib/fleet/read";
import { type Answer, answerOf } from "@/lib/answer";
import { fixturesOn, fixtureState } from "@/lib/fixtures";
import type { Job, JobSummary } from "@/lib/jobs/types";
import { jobsOf } from "./fixtures";

export async function load(device = ""): Promise<Answer<JobSummary[]>> {
  if (fixturesOn()) {
    return playedList(device);
  }
  if (!connected()) return { kind: "not-found" };
  const { viewer, from } = await reading("/jobs");
  const got = await pageData(await callLabd(viewer, "GET /api/job-list", { query: { device } }, from), viewer, "/jobs");
  if (got.kind !== "ok") return got;
  return { kind: "ok", data: (got.data ?? []).map(({ device, ...job }) => ({ ...job, spec: { device } })) };
}

async function playedList(device: string): Promise<Answer<Job[]>> {
  const state = await fixtureState();
  if (state === "error") return answerOf(503, () => []);
  const { status, jobs } = await jobsOf();
  const all = state === "empty" ? [] : jobs;
  return answerOf(status, () => all.filter((j) => !device || j.spec.device === device));
}
