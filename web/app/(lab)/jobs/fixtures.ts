import { fixture, fixtureViewer, type ViewerKind } from "@/lib/fixtures";
import type { Job, JobActs } from "@/lib/jobs/types";

// labd's jobs as the fixtures have them, with what Cancel and Retry did in
// this run of the web, so a retried job's page is there and a canceled one
// reads canceled. Gone when the web's labd client (ticket 143) answers.

type Reply = { status: number; acts?: JobActs };
type Answers = { list: Record<ViewerKind, number>; job: Record<ViewerKind, Record<string, Reply>> };

// What the fixtures hold, read at run time, for the viewer played; nothing
// when fixtures are off.
type Played = { jobs: Job[]; list: number; replies: Record<string, Reply> };

async function played(): Promise<Played | undefined> {
  const viewer = fixtureViewer();
  if (!viewer) return undefined;
  const [jobs, answers] = await Promise.all([fixture<Job[]>("jobs", "jobs"), fixture<Answers>("jobs", "answers")]);
  if (!jobs || !answers) return undefined;
  return { jobs, list: answers.list[viewer], replies: answers.job[viewer] };
}

const none: JobActs = { cancel: false, retry: false };
// A canceled job's id, and when.
const canceled = new Map<string, string>();
// A retried job's id, the job it was retried from, and when.
// The proxy and page bundles must see the same newly created job ids.
type Retries = Map<string, { from: string; at: string }>;
const preview = globalThis as typeof globalThis & { labFixtureRetries?: Retries };
const retried: Retries = (preview.labFixtureRetries ??= new Map());
let next = 1048;

// forget undoes every Cancel and Retry, for the tests.
export function forget() {
  canceled.clear();
  retried.clear();
  next = 1048;
}

function base(p: Played, id: string): Job | undefined {
  const again = retried.get(id);
  if (again) {
    const { from, at: now } = again;
    const was = base(p, from)!;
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
  const job = p.jobs.find((j) => j.id === id);
  return job && structuredClone(job);
}

// The fixtures' job a retried one goes back to, through any retries.
function root(id: string): string {
  for (let r = retried.get(id); r; r = retried.get(id)) id = r.from;
  return id;
}

function replyOf(p: Played, id: string): Reply {
  const key = root(id);
  return Object.hasOwn(p.replies, key) ? p.replies[key] : p.replies["*"];
}

type Answered = { status: number; job?: Job; acts: JobActs };

function answer(p: Played, id: string): Answered {
  const reply = replyOf(p, id);
  if (reply.status !== 200) return { status: reply.status, acts: none };
  const job = base(p, id);
  if (!job) return { status: 404, acts: none };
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

// jobOf is one job as labd answers the viewer, and what they may do to it;
// not found when fixtures are off.
export async function jobOf(id: string): Promise<Answered> {
  const p = await played();
  return p ? answer(p, id) : { status: 404, acts: none };
}

// jobsOf is the Jobs list as labd answers the viewer: its status, and the
// jobs they may read, newest first.
export async function jobsOf(): Promise<{ status: number; jobs: Job[] }> {
  const p = await played();
  if (!p) return { status: 404, jobs: [] };
  const ids = [...[...retried.keys()].toReversed(), ...p.jobs.map((j) => j.id)];
  return { status: p.list, jobs: ids.map((id) => answer(p, id)).flatMap((r) => (r.job ? [r.job] : [])) };
}

export async function cancel(id: string): Promise<boolean> {
  const r = await jobOf(id);
  if (!r.job || !r.acts.cancel) return false;
  canceled.set(id, new Date().toISOString());
  return true;
}

// undo cancels a job Retry queued, while it is still queued: one that has
// started is canceled from its own page, asked twice.
export async function undo(id: string): Promise<boolean> {
  return retried.has(id) && (await jobOf(id)).job?.state === "queued" && (await cancel(id));
}

export async function retry(id: string): Promise<string | null> {
  const r = await jobOf(id);
  if (!r.job || !r.acts.retry) return null;
  const again = String(next++);
  retried.set(again, { from: id, at: new Date().toISOString() });
  return again;
}
