import type { AvailabilityBody } from "@/components/my-macs/types";
import { fixture, fixtureViewer, type ViewerKind } from "@/lib/fixtures";
import type {
  ActKind,
  BootLatency,
  DeviceView,
  Done,
  FleetTimeline,
  MacActs,
  MacPageData,
  MacWindowBody,
  MacRow,
  MacsShown,
  MyMacs,
} from "./types";

// labd's answers to Fleet and a Mac's page as web/test/fixtures/fleet/ has
// them, for the viewer played, with what was done in this run of the web: a
// Lease taken, renewed or ended, a job queued, a mark set. Gone when the
// web's labd client (ticket 143) answers. Nothing here is read without
// LAB_WEB_FIXTURES=1 (lib/fixtures.ts).

type ViewerAnswers = { handle: string; macs: number; my_macs: number; charts: number; pages: Record<string, number> };
type Answers = { viewers: Record<ViewerKind, ViewerAnswers>; acts: Record<ViewerKind, Record<string, MacActs>> };

export type Played = { kind: ViewerKind; handle: string; answers: ViewerAnswers; acts: Record<string, MacActs> };

export async function played(): Promise<Played | undefined> {
  const kind = fixtureViewer();
  if (!kind) return undefined;
  const answers = await fixture<Answers>("fleet", "answers");
  if (!answers) return undefined;
  return { kind, handle: answers.viewers[kind].handle, answers: answers.viewers[kind], acts: answers.acts[kind] ?? {} };
}

// ---- what was done in this run ----

type Held = { holder: string; kind: string; until: number } | null;
const leases = new Map<string, Held>();
const marks = new Map<string, { handle?: string; counted?: boolean }>();
const queued = new Map<string, { mac: string; what: string }>();
const windows = new Map<string, AvailabilityBody>();
let next = 1060;

// forget undoes everything done, for the tests.
export function forget() {
  leases.clear();
  marks.clear();
  windows.clear();
  queued.clear();
  next = 1060;
}

const team = (k: ViewerKind) => k === "m-team" || k === "maintainer" || k === "admin";
const maintainer = (k: ViewerKind) => k === "maintainer" || k === "admin";

const parts = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Brisbane",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});

// labdWhen is a time as labd's Lease words it: "Sun 18:00 AEST".
export function labdWhen(ms: number): string {
  const p: Record<string, string> = {};
  for (const x of parts.formatToParts(new Date(ms))) p[x.type] = x.value;
  return `${p.weekday} ${p.hour}:${p.minute} ${p.timeZoneName}`;
}

const utcTime = (ms: number) => new Date(ms).toISOString().slice(11, 19);

// The acts a Lease fences (ADR 0008), and their name in labd's refusal.
const fenced: Partial<Record<ActKind, string>> = { run: "jobs", boot: "jobs", reset: "a reset", prove: "a reset" };

// A row as it reads after what was done to its Lease in this run.
function rowNow(p: Played, row: MacRow): MacRow {
  const held = leases.get(row.name);
  if (held === undefined) return row;
  const out = structuredClone(row);
  if (held === null) {
    Object.assign(out, { holder: "", holder_kind: "", holder_class: "", until: "", mine: false, can_lease: team(p.kind), why: "" });
    out.menu.live = p.kind === "admin";
    if (out.state === "Leased") out.state = "Free";
    return withReset(p, out);
  }
  const mine = held.holder === p.handle;
  Object.assign(out, {
    holder: held.holder,
    holder_kind: held.kind,
    holder_class: held.kind === "Maintainer" ? "badge-maintainer" : "badge-team",
    until: labdWhen(held.until),
    mine,
    can_lease: false,
    why: mine ? "" : `leased by @${held.holder} until ${labdWhen(held.until)}`,
  });
  out.menu.live = mine;
  if (out.state === "Free") out.state = "Leased";
  return withReset(p, out);
}

// The row's Hard reset as labd's menu offers it after what was done to the
// Lease: to who may send one now, or greyed with why when the Mac itself
// takes none; not offered to one the Lease fences out.
function withReset(p: Played, row: MacRow): MacRow {
  const why = actsNow(p, row.name, row).reset;
  if (why === undefined) return row;
  const fencedOut = why !== "" && why !== row.no_hard_reset;
  Object.assign(row.menu, {
    reset: !fencedOut,
    reset_why: fencedOut ? "" : why,
    reset_sentence: fencedOut ? "" : `Hard reset: ${row.name} is forced to restart now, whatever it is doing`,
  });
  return row;
}

// The acts as labd would answer them after what was done to the Lease:
// its holder passes every fence, nobody else does; a free Mac fences
// everyone but Admin. Not fenced: a Compare or a Performance rerun takes the
// Lease itself on a free Mac.
function actsNow(p: Played, name: string, row: MacRow): MacActs {
  const acts = { ...(p.acts[name] ?? {}) };
  const held = leases.get(name);
  if (held === undefined) return acts;
  for (const kind of Object.keys(acts) as ActKind[]) {
    const what = fenced[kind];
    if (held && held.holder === p.handle) {
      if (what || kind === "compare" || kind === "performance") acts[kind] = kind === "reset" && row.no_hard_reset ? row.no_hard_reset : "";
    } else if (held) {
      if (what || kind === "compare" || kind === "performance")
        acts[kind] = maintainer(p.kind)
          ? `${name} is leased by @${held.holder} until ${utcTime(held.until)}; its holder does that, or a Maintainer ends the Lease first (\`lab release ${name} --force\`)`
          : `@${p.handle} needs their own Lease on ${name} for ${what ?? "jobs"}: \`lab lease ${name}\`; it is leased by @${held.holder} until ${utcTime(held.until)}`;
    } else {
      if (kind === "compare" || kind === "performance") acts[kind] = "";
      else if (what) acts[kind] = p.kind === "admin" ? (kind === "reset" && row.no_hard_reset) || "" : `@${p.handle} needs their own Lease on ${name} for ${what}: \`lab lease ${name}\``;
    }
  }
  if (held === null || held?.holder === p.handle) delete acts.end_lease;
  return acts;
}

// ---- answers ----

export type Got<T> = { status: number; data?: T };

// GET /api/macs as the viewer has it.
export async function macsOf(p: Played): Promise<Got<MacsShown>> {
  if (p.answers.macs !== 200) return { status: p.answers.macs };
  const data = await fixture<MacsShown>("fleet", `macs-${p.kind}`);
  if (!data) return { status: 404 };
  for (const r of data.rows ?? []) for (const s of r.slots ?? []) s.macs = (s.macs ?? []).map((m) => rowNow(p, m));
  return { status: 200, data };
}

// GET /api/devices.
export async function devicesOf(p: Played): Promise<DeviceView[]> {
  if (p.answers.macs !== 200 && p.answers.my_macs !== 200) return [];
  return (await fixture<DeviceView[]>("fleet", "devices")) ?? [];
}

// GET /api/my-macs.
export async function myMacsOf(p: Played): Promise<Got<MyMacs>> {
  if (p.answers.my_macs !== 200) return { status: p.answers.my_macs };
  const data = await fixture<MyMacs>("fleet", "my-macs");
  return data ? { status: 200, data } : { status: 404 };
}

type PlayedBoots = BootLatency & { extra: [string, number, number][] };
export async function chartsOf(p: Played): Promise<Got<{ latency: BootLatency; timeline: FleetTimeline }>> {
  if (p.answers.charts !== 200) return { status: p.answers.charts };
  const [latency, timeline] = await Promise.all([fixture<PlayedBoots>("fleet", "latency"), fixture<FleetTimeline>("fleet", "timeline")]);
  if (!latency || !timeline) return { status: 404 };
  return { status: 200, data: playedCharts(latency, timeline) };
}

// Expand the long histories only when playing Fleet.
export function playedCharts(latency: PlayedBoots, timeline: FleetTimeline) {
  const { extra, ...history } = latency;
  const patterns = timeline.macs.slice();
  let job = 2000;
  const end = Date.parse(history.to);
  const length = end - Date.parse(history.from);
  for (const [name, count, median] of extra) {
    const samples = Array.from({ length: count }, (_, i) => ({
      time: new Date(end - 60000 - i * length / count).toISOString(),
      seconds: count === 1500 && i === 0 ? 493 : median + (i * 7 % 11) - 5,
      job: String(job++),
    }));
    history.macs.push({ name, samples });
    timeline.macs.push({ name, intervals: patterns[history.macs.length % patterns.length].intervals });
  }
  return { latency: history, timeline };
}

// GET /api/macs/{name}, every tab in one, and what else the viewer may do.
export async function macPageOf(p: Played, name: string): Promise<Got<{ page: MacPageData; acts: MacActs }>> {
  const status = p.answers.pages[name] ?? p.answers.pages["*"];
  if (status !== 200) return { status };
  const pages = await fixture<Record<string, MacPageData>>("fleet", `mac-${p.kind}`);
  const page = pages?.[name];
  if (!page) return { status: 404 };
  page.Mac = rowNow(p, page.Mac);
  const mark = marks.get(name);
  if (mark?.handle !== undefined) page.Mac.handle = { handle: mark.handle, state: "marked", words: `marked @${mark.handle} by a Maintainer` };
  if (mark?.counted !== undefined) {
    page.Facts.Marked = mark.counted;
    page.Facts.Counted = mark.counted ? "Counted: marked by a Maintainer" : "Not counted: no Maintainer has marked it";
  }
  const window = windows.get(name);
  if (window && page.Facts.Availability) {
    page.Facts.Window = windowWords(window);
    const a = page.Facts.Availability;
    Object.assign(a, { mode: window.mode, from: window.from ?? a.from, to: window.to ?? a.to, current_schedule: page.Facts.Window });
    a.days = (a.days ?? []).map((d) => ({ ...d, checked: (window.day ?? []).includes(d.value) }));
  }
  const held = leases.get(name);
  if (held !== undefined && page.Team) {
    const watching = held ? held.holder === p.handle : p.kind === "admin";
    if (watching && !page.Live) {
      page.Fence = null;
      page.Live = { API: "", CSRF: "", ViewOnly: false, NotNow: "", Screen: "", ScreenAt: "", Logs: "journal", Events: [], Reset: null };
    } else if (!watching) {
      page.Live = null;
      page.Fence = held
        ? { Holder: held.holder, Until: labdWhen(held.until), CanLease: false, Why: "" }
        : { Holder: "", Until: "", CanLease: page.Mac.can_lease, Why: "" };
    }
  }
  return { status: 200, data: { page, acts: actsNow(p, name, page.Mac) } };
}

// GET /api/devices/{name}/logs?source=journal: the Mac's journal now.
export async function journalOf(p: Played, name: string): Promise<string | undefined> {
  const got = await macPageOf(p, name);
  if (!got.data?.page.Live) return undefined;
  return (await fixture<Record<string, string>>("fleet", "journal"))?.[name];
}

// ---- what the viewer does, answered as labd would ----

export type { Done };

const notFound: Done = { done: false, said: "The lab has no such Mac." };

async function rowFor(p: Played, name: string): Promise<{ row: MacRow; acts: MacActs } | undefined> {
  const got = await macPageOf(p, name);
  return got.data ? { row: got.data.page.Mac, acts: got.data.acts } : undefined;
}

// POST /api/devices/{name}/lease: take one, or renew one's own.
export async function lease(name: string, hours: number): Promise<Done> {
  const p = await played();
  const at = p && (await rowFor(p, name));
  if (!p || !at) return notFound;
  const kind = maintainer(p.kind) ? "Maintainer" : "M team";
  if (at.row.mine) {
    const until = Date.now() + (hours || 4) * 3600_000;
    leases.set(name, { holder: p.handle, kind, until });
    return { done: true, said: `Your Lease on ${name} runs until ${labdWhen(until)}.` };
  }
  if (!at.row.can_lease) return { done: false, said: at.row.why ? `${name} takes no Lease now: ${at.row.why}.` : `You may not take a Lease on ${name}.` };
  // As labd: no length asked is 4 hours (lease.go, leaseDefault).
  const until = Date.now() + (maintainer(p.kind) ? Math.min(hours || 4, 24) : 4) * 3600_000;
  leases.set(name, { holder: p.handle, kind, until });
  return { done: true, said: `You hold ${name}'s Lease until ${labdWhen(until)}.` };
}

// DELETE /api/devices/{name}/lease: release one's own, or with force a
// Maintainer ends another person's, saying why.
export async function release(name: string, force: boolean, why: string): Promise<Done> {
  const p = await played();
  const at = p && (await rowFor(p, name));
  if (!p || !at) return notFound;
  if (at.row.mine) {
    leases.set(name, null);
    return { done: true, said: `Your Lease on ${name} has ended.` };
  }
  if (!force || at.acts.end_lease === undefined) return { done: false, said: `You hold no Lease on ${name}.` };
  if (at.acts.end_lease) return { done: false, said: at.acts.end_lease };
  const was = at.row.holder;
  leases.set(name, null);
  return { done: true, said: `@${was}'s Lease on ${name} has ended${why ? `: ${why}` : ""}.` };
}

const words: Record<string, string> = {
  run: "A known-good run",
  boot: "A boot",
  compare: "A Compare",
  performance: "A Performance rerun",
};

// POST /api/jobs: a job on the Mac, if labd would queue it.
export async function queue(name: string, kind: "run" | "boot" | "compare" | "performance"): Promise<Done> {
  const p = await played();
  const at = p && (await rowFor(p, name));
  if (!p || !at) return notFound;
  const why = at.acts[kind];
  if (why === undefined) return notFound;
  if (why) return { done: false, said: why };
  const id = String(next++);
  queued.set(id, { mac: name, what: words[kind] });
  return { done: true, said: `Job ${id} is queued on ${name}.`, job: id };
}

// Cancels a job queued here while it still waits.
export async function unqueue(id: string): Promise<Done> {
  const job = queued.get(id);
  if (!job) return { done: false, said: `Job ${id} has started: cancel it from its page.` };
  queued.delete(id);
  return { done: true, said: `Job ${id} is canceled.` };
}

// POST /api/devices/{name}/reset, or with ?prove= a Proving reset.
export async function reset(name: string, port?: string): Promise<Done> {
  const p = await played();
  const at = p && (await rowFor(p, name));
  if (!p || !at) return notFound;
  const why = at.acts[port ? "prove" : "reset"];
  if (why === undefined) return notFound;
  if (why) return { done: false, said: `No Hard reset was sent: ${why}` };
  return { done: true, said: port ? `A Proving reset went to the ${port} cable.` : `A Hard reset went to ${name}.` };
}

// PATCH /api/devices/{name} with the Mac's handle, and POST …/counted.
export async function mark(name: string, m: { handle?: string; counted?: boolean }): Promise<Done> {
  const p = await played();
  const got = p && (await macPageOf(p, name));
  if (!p || !got?.data) return notFound;
  if (m.handle !== undefined && got.data.acts.handle !== "") return { done: false, said: "Only a Maintainer marks a Mac's handle." };
  if (m.counted !== undefined && !got.data.page.MayCount) return { done: false, said: "Only a Maintainer marks a Volunteer's Mac Counted." };
  marks.set(name, { ...marks.get(name), ...m });
  return { done: true, said: m.handle !== undefined ? `${name}'s handle is @${m.handle}.` : m.counted ? `${name} is Counted.` : `${name} is not Counted.` };
}

// POST /api/macs/{name}/window, the Admin's override, for the enrollment
// the page showed (device_id): a Mac enrolled again since is not changed.
export async function overrideWindow(name: string, body: MacWindowBody): Promise<Done> {
  const p = await played();
  const got = p && (await macPageOf(p, name));
  if (!p || !got?.data) return notFound;
  if (!got.data.page.Admin) return { done: false, said: "Only Admin overrides a Volunteer's Availability window." };
  if (!body.device_id || body.device_id !== got.data.page.Facts.DeviceID) return { done: false, said: `${name} was enrolled again since this page was shown: nothing has changed.` };
  windows.set(name, { mode: body.mode, day: body.day, from: body.from, to: body.to });
  return { done: true, said: `${name}'s Availability window is changed.` };
}

const dayName: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

// A window as the Mac's facts word it.
function windowWords(w: AvailabilityBody): string {
  if (w.mode === "always") return "always";
  if (w.mode === "closed") return "closed";
  return `${(w.day ?? []).map((d) => dayName[d] ?? d).join(", ")} ${w.from}-${w.to}`;
}
