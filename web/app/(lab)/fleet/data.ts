import type { Schemas } from "@/lib/labd/contract";
import { missingRecord } from "@/lib/labd/ahead";
import { timelineStates, type Interval, type MacCard } from "@/lib/fleet/types";
import { callLabd } from "@/lib/labd/client";
import { connected, pageData, reading } from "@/lib/fleet/read";
import { load as loadJob } from "@/app/(lab)/jobs/[id]/data";
import { load as loadJobs } from "@/app/(lab)/jobs/data";
import { type Answer, answerOf } from "@/lib/answer";
import { fixturesOn, fixtureState } from "@/lib/fixtures";
import { chartsOf, devicesOf, macsOf, myMacsOf, played } from "@/lib/fleet/played";
import type { BootLatency, FleetTimeline, HandsRow, MacRow } from "@/lib/fleet/types";
import type { Job, JobActs } from "@/lib/jobs/types";
import { load as loadMac, type MacPage } from "../macs/[name]/data";

// A Mac as Fleet lists it: labd's row (GET /api/macs, or a Volunteer's card
// from GET /api/fleet-own), its Chip, kernel and the job it runs.
export type FleetMac = {
  row: MacRow;
  chip: string;
  kernel: string;
  // The job it runs now, and since when.
  job: { id: string; since: string } | null;
  // A Volunteer's card has no Lease menu.
  card: boolean;
};

export type FleetData = {
  enroll?: boolean;
  lend?: boolean;
  team?: boolean;
  people?: Schemas["GlobePerson"][];
  myPin?: Schemas["GlobeProfile"];
  macs: FleetMac[];
  needsHands: HandsRow[];
  empty: string;
  // Only for those labd shows them to: the two series labd returns.
  charts: { latency: BootLatency; timeline: FleetTimeline } | null;
  // When labd answered, for the time a job has run.
  at: string;
};

export async function load(globe = false, history = false): Promise<Answer<FleetData>> {
  if (fixturesOn()) {
    return playedFleet();
  }
  if (!connected()) return { kind: "not-found" };
  const { viewer, from } = await reading("/fleet");
  const got = await callLabd(viewer, "GET /api/macs", globe ? { query: { globe: history ? "1" : "live" } } : {}, from);
  const at = new Date().toISOString();
  if (got.ok) {
    const { rows, needs_hands, empty, latency, timeline } = got.data;
    const macs = (rows ?? []).flatMap((r) =>
      (r.slots ?? []).flatMap((s) =>
        (s.macs ?? []).map((row) => ({
          row,
          chip: s.chip,
          kernel: row.kernel,
          job: running(row),
          card: false,
        })),
      ),
    );
    return {
      kind: "ok",
      data: {
        team: true,
        people: got.data.globe_people,
        myPin: got.data.globe_me,
        enroll: got.data.enroll,
        lend: got.data.lend,
        macs,
        needsHands: needs_hands ?? [],
        empty,
        at,
        charts: {
          latency: { ...latency, macs: (latency.macs ?? []).map((m) => ({ ...m, samples: m.samples ?? [] })) },
          timeline: {
            ...timeline,
            macs: (timeline.macs ?? []).map((m) => ({
              ...m,
              intervals: (m.intervals ?? []).filter((i): i is Interval => timelineStates.some((state) => i.state === state)),
            })),
          },
        },
      },
    };
  }
  if (!missingRecord(got)) return pageData<never>(got, viewer, "/fleet");
  const mine = await pageData(await callLabd(viewer, "GET /api/fleet-own", {}, from), viewer, "/fleet");
  if (mine.kind !== "ok") return mine;
  return cardsOf(mine.data.cards ?? [], at, mine.data.leave);
}

function running(row: Pick<MacRow, "job" | "since">) {
  return row.job ? { id: row.job, since: row.since } : null;
}

async function playedFleet(): Promise<Answer<FleetData>> {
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
        for (const row of s.macs ?? [])
          list.push({ row, chip: s.chip, kernel: devices.get(row.name)?.kernel ?? "", job: jobOf(row.name), card: false });
    const charts = await chartsOf(p);
    return answerOf(200, () => ({
      team: true,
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
  return cardsOf(cards, at, mine.data.leave, p.handle, devices, jobOf);
}

function cardsOf(
  cards: MacCard[],
  at: string,
  lend: boolean,
  handle = "",
  devices?: Map<string, { kernel: string }>,
  jobOf?: (name: string) => FleetMac["job"],
): Answer<FleetData> {
  return answerOf(200, () => ({
    lend,
    macs: cards.map((c) => ({
      row: {
        name: c.name,
        lent: true,
        hands_job: c.hands_job,
        at_mac: c.macos_wait,
        kind: "Volunteer's",
        volunteer: handle,
        cable: "",
        no_hard_reset: "",
        configuration: c.configuration,
        state: c.state,
        state_class: c.state_class ?? "",
        acts: {},
        hours: false,
        kernel: c.kernel,
        job: c.job,
        since: c.since,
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
        chip: c.chip,
        picture: "",
        menu: { live: false, reset: false, reset_why: "", reset_sentence: "", cancel_job: "", cancel_sentence: "" },
        handle: null,
      },
      chip: c.chip,
      kernel: devices?.get(c.name)?.kernel ?? c.kernel ?? "",
      job: jobOf?.(c.name) ?? running(c),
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
  job: { job: Job; acts: JobActs; start?: number; next?: number } | null;
};

// inspect is what the side panel shows of a Mac: the job it runs, else its
// latest job the viewer may read, and its page's live part.
export async function inspect(name: string, running: string | undefined): Promise<Inspected> {
  const mac = await loadMac(name, { tab: "live" });
  const page = mac.kind === "ok" ? mac.data : null;
  let id = running;
  if (!id && !fixturesOn()) {
    const overview = await loadMac(name);
    if (overview.kind === "ok") id = overview.data.page.Jobs?.[0]?.id;
  } else if (!id) {
    const jobs = await loadJobs(name);
    id = jobs.kind === "ok" ? jobs.data[0]?.id : (page?.page.Jobs ?? [])[0]?.id;
  }
  const job = id ? await loadJob(id) : undefined;
  return { name, mac: page, job: job?.kind === "ok" ? job.data : null };
}
