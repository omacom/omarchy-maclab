// What labd answers Fleet and a Mac's page, as api/openapi.yaml has it, and
// what the pages need that no route answers yet (each marked so).

import type { AvailabilityBody, AvailabilityEditor, MacJobRow, RecordShownLine } from "@/components/my-macs/types";

export type { MacJobRow, RecordShownLine };

// MacMenu: what a Mac's ⋯ menu adds to the Lease's buttons, for who may.
export type MacMenu = {
  live: boolean;
  reset: boolean;
  reset_why: string;
  reset_sentence: string;
  cancel_job: string;
  cancel_sentence: string;
};

export type MacHandle = { handle?: string; state: string; words: string };

// MacRow: a Mac as labd shows it to the viewer, its state in words and its
// colour's class (page_macs.go, macState), who holds its Lease until when,
// and whether the viewer may take, renew or release it.
export type MacRow = {
  name: string;
  kind: string;
  volunteer: string;
  cable: string;
  no_hard_reset: string;
  configuration: string;
  state: string;
  state_class: string;
  old_agent: string;
  lab_agent: string;
  holder: string;
  holder_kind: string;
  holder_class: string;
  until: string;
  can_lease: boolean;
  mine: boolean;
  why: string;
  warning: string;
  board: string;
  picture: string;
  menu: MacMenu;
  handle: MacHandle | null;
};

export type MacsSlot = { chip: string; made: boolean; wide: boolean; macs: MacRow[] | null };
export type MacsRow = { row: string; slots: MacsSlot[] | null };
export type HandsRow = { name: string; why: string };

// GET /api/macs: Macs by Chip, and the Macs waiting for a person.
export type MacsShown = { rows: MacsRow[] | null; needs_hands: HandsRow[] | null; empty: string };

// The part of DeviceView (GET /api/devices) Fleet reads: a Mac's kernel and
// the job it runs.
export type DeviceView = {
  name: string;
  state: string;
  kernel: string;
  known_good?: string;
  active_job?: string;
  last_seen: string;
};

// The part of MacCard (GET /api/my-macs) Fleet reads for a Volunteer.
export type MacCard = {
  name: string;
  configuration: string;
  state: string;
  reason: string;
  holder: string;
  holder_kind: string;
  until: string;
  jobs: MacJobRow[] | null;
};

export type MyMacs = { cards: MacCard[] | null };

export type MacFacts = {
  Volunteers: boolean;
  AccessLevel: string;
  Window: string;
  KnownGood: string;
  Kernel: string;
  Agent: string;
  LastSeen: string;
  Reason: string;
  Queued: number;
  LabAgent: string;
  UpdateLine: string;
  Cable: string;
  NoHardReset: string;
  Counted: string;
  Marked: boolean;
  DeviceID: string;
  WindowPending: string;
  SitePaused: boolean;
  Availability: AvailabilityEditor | null;
};

// LiveFence stands in place of Live for one who watches the Mac only under
// their own Lease and holds none.
export type LiveFence = { Holder: string; Until: string; CanLease: boolean; Why: string };
export type LiveReset = { Why: string; Sentence: string };

// LiveData: the Mac's screen and journal. Screen is the latest kept
// capture's address (see screenSrc in app/(lab)/macs/[name]/data.ts).
export type LiveData = {
  API: string;
  CSRF: string;
  ViewOnly: boolean;
  NotNow: string;
  Screen: string;
  ScreenAt: string;
  Logs: string;
  Events: RecordShownLine[] | null;
  Reset: LiveReset | null;
};

// GET /api/macs/{name}: a Mac's page as it shows the viewer.
export type MacPageData = {
  Tab: string;
  Flash: string;
  Mac: MacRow;
  Path: string;
  Back: string;
  BackLabel: string;
  Team: boolean;
  Maintainer: boolean;
  Admin: boolean;
  MayCount: boolean;
  MayUpdate: boolean;
  Stream: string;
  Changes: string;
  Facts: MacFacts;
  Jobs: MacJobRow[] | null;
  Hands: string;
  MacOSWait: string;
  Fence: LiveFence | null;
  Live: LiveData | null;
  Leases: RecordShownLine[] | null;
  MacRecord: RecordShownLine[] | null;
  Audit: RecordShownLine[] | null;
  Exec: RecordShownLine[] | null;
  ShowAudit: boolean;
};

// What else the viewer may do on a Mac. Not in api/openapi.yaml yet: no
// route answers it; it is shaped after what labd's rule (s.may) decides for
// each act. A kind left out is not offered to the viewer; "" is offered
// now; a sentence, in labd's words, is why not now.
export const actKinds = ["run", "boot", "compare", "performance", "reset", "prove", "handle", "end_lease"] as const;
export type ActKind = (typeof actKinds)[number];
export type MacActs = Partial<Record<ActKind, string>>;

// Boot latency per Mac over time: each boot's seconds and the job that
// booted it. Not in api/openapi.yaml yet: no route answers it.
export type BootSample = { time: string; seconds: number; job: string };
export type BootLatency = { from: string; to: string; macs: { name: string; samples: BootSample[] }[] };

// The fleet timeline: each Mac's states over a day; time the lab did not
// hear a Mac is left out. Not in api/openapi.yaml yet: no route answers it.
export const timelineStates = ["busy", "idle", "needs_hands", "recovering"] as const;
export type TimelineState = (typeof timelineStates)[number];
export type Interval = { start: string; end: string; state: TimelineState };
export type FleetTimeline = { from: string; to: string; macs: { name: string; intervals: Interval[] }[] };

// LeaseRequest and Lease: POST /api/devices/{name}/lease.
export type LeaseRequest = { holder: string; ttl_sec: number };
export type Lease = { holder: string; expires: string; warning?: string };

// What labd answered an action: done, with its sentence (and the job it
// queued), or refused in its words.
// MacWindowBody: an Admin's change of a Volunteer's Mac's window, for the
// enrollment the page showed (POST /api/macs/{name}/window).
export type MacWindowBody = AvailabilityBody & { device_id: string };

export type Done = { done: true; said: string; job?: string } | { done: false; said: string };
