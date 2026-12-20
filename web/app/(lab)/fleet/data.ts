import { load as loadJob } from "@/app/(lab)/jobs/[id]/data";
import { load as loadJobs } from "@/app/(lab)/jobs/data";
import { type Answer, answerOf } from "@/lib/answer";
import { fixtureState } from "@/lib/fixtures";
import { chartsOf, devicesOf, macsOf, myMacsOf, played } from "@/lib/fleet/played";
import type { BootLatency, FleetTimeline, HandsRow, MacRow } from "@/lib/fleet/types";
import type { Job, JobActs } from "@/lib/jobs/types";
import { load as loadMac, type MacPage } from "../macs/[name]/data";

// A Mac as Fleet lists it: labd's row (GET /api/macs, or a Volunteer's card
// from GET /api/my-macs), its Chip, kernel and the job it runs (GET
// /api/devices, GET /api/jobs).
export type FleetMac = {
  row: MacRow;
  chip: string;
  kernel: string;
  // The job it runs now, and since when.
  job: { id: string; since: string } | null;
  // A card from GET /api/my-macs carries no menu and no colour class.
  card: boolean;
};

export type FleetData = {
  macs: FleetMac[];
  needsHands: HandsRow[];
  empty: string;
  // Only for those labd shows them to: no route answers them yet.
  charts: { latency: BootLatency; timeline: FleetTimeline } | null;
  // When labd answered, for the time a job has run.
  at: string;
};

// load is Fleet as labd answers the viewer, read from the fixtures until the
// web's labd client (ticket 143) answers. A viewer labd shows no Mac list to
// (GET /api/macs refused) gets their own Macs (GET /api/my-macs), or the
// refusal.
export async function load(): Promise<Answer<FleetData>> {
  const state = await fixtureState();
  if (state === "error") return answerOf(503, () => null as never);
  const p = await played();
  if (!p) return { kind: "not-found" };
  const at = new Date().toISOString();
  const devices = new Map((await devicesOf(p)).map((d) => [d.name, d]));
  const jobs = await loadJobs();
  const created = new Map(jobs.kind === "ok" ? jobs.data.map((j) => [j.id, j.created]) : []);
  const jobOf = (name: string) => {
    const id = devices.get(name)?.active_job;
    return id ? { id, since: created.get(id) ?? "" } : null;
  };

  const macs = await macsOf(p);
  if (macs.status === 200 && macs.data) {
    const list: FleetMac[] = [];
    for (const r of macs.data.rows ?? [])
      for (const s of r.slots ?? [])
        for (const row of s.macs ?? []) list.push({ row, chip: s.chip, kernel: devices.get(row.name)?.kernel ?? "", job: jobOf(row.name), card: false });
    const charts = await chartsOf(p);
    return answerOf(200, () => ({
      macs: state === "empty" ? [] : list,
      needsHands: state === "empty" ? [] : (macs.data!.needs_hands ?? []),
      empty: state === "empty" ? "No Mac is enrolled." : macs.data!.empty,
      charts: state === "empty" ? null : (charts.data ?? null),
      at,
    }));
  }
  if (macs.status === 401) return { kind: "sign-in" };
  const mine = await myMacsOf(p);
  if (mine.status !== 200 || !mine.data) return answerOf(mine.status, () => null as never);
  const cards = state === "empty" ? [] : (mine.data.cards ?? []);
  return answerOf(200, () => ({
    macs: cards.map((c) => ({
      row: {
        name: c.name,
        kind: "Volunteer's",
        volunteer: p.handle,
        cable: "",
        no_hard_reset: "",
        configuration: c.configuration,
        state: c.state,
        state_class: "",
        old_agent: "",
        lab_agent: "",
        holder: c.holder,
        holder_kind: c.holder_kind,
        holder_class: "",
        until: c.until,
        can_lease: false,
        mine: false,
        why: "",
        warning: "",
        board: "",
        picture: "",
        menu: { live: false, reset: false, reset_why: "", reset_sentence: "", cancel_job: "", cancel_sentence: "" },
        handle: null,
      },
      chip: "",
      kernel: devices.get(c.name)?.kernel ?? "",
      job: jobOf(c.name),
      card: true,
    })),
    needsHands: [],
    empty: "You lend no Mac to the lab.",
    charts: null,
    at,
  }));
}

export type Inspected = {
  name: string;
  mac: MacPage | null;
  job: { job: Job; acts: JobActs } | null;
};

// inspect is what the side panel shows of a Mac: the job it runs, else its
// latest job the viewer may read, and its page's live part.
export async function inspect(name: string, running: string | undefined): Promise<Inspected> {
  const mac = await loadMac(name);
  const page = mac.kind === "ok" ? mac.data : null;
  let id = running;
  if (!id) {
    const jobs = await loadJobs(name);
    id = jobs.kind === "ok" ? jobs.data[0]?.id : (page?.page.Jobs ?? [])[0]?.id;
  }
  const job = id ? await loadJob(id) : undefined;
  return { name, mac: page, job: job?.kind === "ok" ? job.data : null };
}
