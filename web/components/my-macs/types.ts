// What labd answers GET /api/my-macs and the forms of a card, as the
// schemas of api/openapi.yaml name them (MyMacs, MacCard and theirs). The
// web's client (ticket 143) generates these from the contract; until then
// they are written out here, member for member.

export type ChangedTerms = { date: string; sha256: string };

export type RecordShownLine = { when: string; line: string };

export type CardHands = { title: string; why: string; last_log: string; since: string; steps: string[] | null };

export type CardReport = { id: string; job: string; when: string; hidden: boolean };

export type CardCommand = { line: string; what: string };

export type MacJobRow = { id: string; what: string; by: string; state: string; state_class: string; when: string };

export type AvailabilityDay = { value: string; label: string; checked: boolean };

export type AvailabilityEditor = {
  mode: string;
  from: string;
  to: string;
  zone: string;
  mixed_hours: boolean;
  current_schedule: string;
  days: AvailabilityDay[] | null;
};

export type MacCard = {
  device_id: string;
  name: string;
  configuration: string;
  state: string;
  reason: string;
  hands: CardHands | null;
  schedule: string;
  zone: string;
  window: string;
  rules: string[] | null;
  has_always: boolean;
  pending: string;
  availability: AvailabilityEditor | null;
  paused_here: boolean;
  limited: boolean;
  access_level: string;
  publishing: boolean;
  performance: boolean;
  eligible: boolean;
  topic: string;
  topic_refused: string;
  job_notices: boolean;
  holder: string;
  holder_kind: string;
  holder_class: string;
  until: string;
  agent: string;
  lab_agent: string;
  update_line: string;
  agent_change: string;
  macos: string;
  macos_wait: string;
  jobs: MacJobRow[] | null;
  reports: CardReport[] | null;
  record: RecordShownLine[] | null;
  audit: RecordShownLine[] | null;
  exec: RecordShownLine[] | null;
  commands: CardCommand[] | null;
  leave_sentence: string;
};

export type LeftMac = { name: string; when: string; who: string };

export type MyMacs = {
  terms: ChangedTerms | null;
  leave: boolean;
  lends: number;
  cap: number;
  at_cap: boolean;
  cards: MacCard[] | null;
  left: LeftMac[] | null;
};

// The macOS runner's one-time line (MacOSLine), the answer to Set up macOS.
export type MacOSLine = { line: string; expires: string };

// The bodies of a card's forms (PauseBody, AvailabilityBody, ConfirmBody).
export type PauseBody = { until?: string; confirm?: boolean };
export type AvailabilityBody = { mode: string; day?: string[]; from?: string; to?: string };
export type ConfirmBody = { confirm?: boolean };

// A card's acts, by the address of each under /api/my-macs/{name}/, and the
// one of a Mac's page it offers: "at-mac", POST /api/devices/{name}/macos/at-mac.
export type MyMacAct =
  | { act: "pause"; body: PauseBody }
  | { act: "resume" }
  | { act: "limit"; body: ConfirmBody }
  | { act: "remove-limit" }
  | { act: "window"; body: AvailabilityBody }
  | { act: "leave"; body: { device_id: string; confirm?: boolean } }
  | { act: "delete-report"; report: string; body: ConfirmBody }
  | { act: "at-mac" };

// What the page has of each Mac besides its card: the Compare that waits for
// a person at it, from the Mac's own JSON (GET /api/macs/{name}, its Hands),
// "" when none does.
export type MyMacsData = { mine: MyMacs; hands: Record<string, string> };
