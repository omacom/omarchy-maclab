import { fixtureViewer } from "@/lib/fixtures";
import type { Job, JobActs } from "@/lib/jobs/types";
import answers from "@/test/fixtures/jobs/answers.json";
import jobs from "@/test/fixtures/jobs/jobs.json";

// labd's jobs as the fixtures have them, with what Cancel and Retry did in
// this run of the web, so a retried job's page is there and a canceled one
// reads canceled. Gone when the web's labd client (ticket 143) answers.

type Reply = { status: number; acts?: JobActs };

const none: JobActs = { cancel: false, retry: false };
// A canceled job's id, and when.
const canceled = new Map<string, string>();
// A retried job's id, the job it was retried from, and when.
const retried = new Map<string, { from: string; at: string }>();
let next = 1048;

// forget undoes every Cancel and Retry, for the tests.
export function forget() {
  canceled.clear();
  retried.clear();
  next = 1048;
}

function base(id: string): Job | undefined {
  const again = retried.get(id);
  if (again) {
    const { from, at: now } = again;
    const was = base(from)!;
    return {
      ...structuredClone(was),
      id,
      state: "queued",
      outcome: undefined,
      summary: undefined,
      canceled: undefined,
      created: now,
      updated: now,
      events: [{ time: now, msg: "queued" }],
      result: { booted: false },
      retry_of: from,
    };
  }
  const job = (jobs as Job[]).find((j) => j.id === id);
  return job && structuredClone(job);
}

// The fixtures' job a retried one goes back to, through any retries.
function root(id: string): string {
  for (let r = retried.get(id); r; r = retried.get(id)) id = r.from;
  return id;
}

function replyOf(id: string): Reply {
  const byId: Record<string, Reply> = answers.job[fixtureViewer()];
  return byId[root(id)] ?? byId["*"];
}

// jobOf is one job as labd answers the viewer, and what they may do to it.
export function jobOf(id: string): { status: number; job?: Job; acts: JobActs } {
  const job = base(id);
  const reply = replyOf(id);
  if (!job || reply.status !== 200) return { status: job ? reply.status : 404, acts: none };
  const now = canceled.get(id);
  if (now) {
    job.state = "done";
    job.outcome = "canceled";
    job.canceled = true;
    job.summary = "canceled";
    job.updated = now;
    job.events = [...(job.events ?? []), { time: now, msg: "done: canceled" }];
    return { status: 200, job, acts: { cancel: false, retry: reply.acts?.retry || reply.acts?.cancel || false } };
  }
  if (retried.has(id)) return { status: 200, job, acts: { cancel: true, retry: false } };
  return { status: 200, job, acts: reply.acts ?? none };
}

// jobsSeen are the jobs the viewer may read, newest first, as labd lists them.
export function jobsSeen(): Job[] {
  const ids = [...[...retried.keys()].toReversed(), ...(jobs as Job[]).map((j) => j.id)];
  return ids.map((id) => jobOf(id)).flatMap((r) => (r.job ? [r.job] : []));
}

export function listStatus(): number {
  return answers.list[fixtureViewer()];
}

export function cancel(id: string): boolean {
  const r = jobOf(id);
  if (!r.job || !r.acts.cancel) return false;
  canceled.set(id, new Date().toISOString());
  return true;
}

// undo cancels a job Retry queued, while it is still queued: one that has
// started is canceled from its own page, asked twice.
export function undo(id: string): boolean {
  return retried.has(id) && jobOf(id).job?.state === "queued" && cancel(id);
}

export function retry(id: string): string | null {
  const r = jobOf(id);
  if (!r.job || !r.acts.retry) return null;
  const again = String(next++);
  retried.set(again, { from: id, at: new Date().toISOString() });
  return again;
}
