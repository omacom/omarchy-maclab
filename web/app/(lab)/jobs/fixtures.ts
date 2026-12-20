import { fixtureViewer } from "@/lib/fixtures";
import type { Job, JobActs } from "@/lib/jobs/types";
import answers from "@/test/fixtures/jobs/answers.json";
import jobs from "@/test/fixtures/jobs/jobs.json";

// labd's jobs as the fixtures have them, with what Cancel and Retry did in
// this run of the web, so a retried job's page is there and a canceled one
// reads canceled. Gone when the web's labd client (ticket 143) answers.

type Reply = { status: number; acts?: JobActs };

const none: JobActs = { cancel: false, retry: false };
const canceled = new Set<string>();
// A retried job's id, and the job it was retried from.
const retried = new Map<string, string>();
let next = 1048;

// forget undoes every Cancel and Retry, for the tests.
export function forget() {
  canceled.clear();
  retried.clear();
  next = 1048;
}

function base(id: string): Job | undefined {
  const from = retried.get(id);
  if (from) {
    const was = base(from)!;
    const now = new Date().toISOString();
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

function replyOf(id: string): Reply {
  const byId: Record<string, Reply> = answers.job[fixtureViewer()];
  return byId[retried.get(id) ?? id] ?? byId["*"];
}

// jobOf is one job as labd answers the viewer, and what they may do to it.
export function jobOf(id: string): { status: number; job?: Job; acts: JobActs } {
  const job = base(id);
  const reply = replyOf(id);
  if (!job || reply.status !== 200) return { status: job ? reply.status : 404, acts: none };
  if (canceled.has(id)) {
    const now = new Date().toISOString();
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
  canceled.add(id);
  return true;
}

export function retry(id: string): string | null {
  const r = jobOf(id);
  if (!r.job || !r.acts.retry) return null;
  const again = String(next++);
  retried.set(again, id);
  return again;
}
