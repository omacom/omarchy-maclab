// The shapes of labd's answers that the pages of Builds & Releases and People
// read, by the names of labd's Go types in api/openapi.yaml. The web's typed
// labd client (ticket 143) brings these written from the contract itself;
// until then they are written out here, and each fixture is held to them.
//
// People, builds, package sets, Releases (/api/installed), verdicts and
// Promotion are on main's contract. /api/me, /api/candidates, /api/releases,
// /api/boot and a build's cancel asking twice are ticket 174's (pull request
// 206), not on main yet: their shapes are that pull request's, which are the
// Go pages' own view models.

// A write labd asks twice about: the sentence to confirm, then done.
export type FormAsked = { confirm: string };
export type FormDone = { done: boolean };

// People (GET /api/people, GET /api/people/{id}).
export type RecordShownLine = { when: string; line: string };
export type PeopleRequest = {
  account_id: number;
  handle: string;
  model: string;
  note: string;
  contact: string;
  asked: string;
};
export type ForgetRequest = {
  account_id: number;
  handle: string;
  asked: string;
  by: string;
  maintainer: boolean;
  sentence: string;
  why: string;
};
export type PersonShown = {
  account_id: number;
  handle: string;
  kind: string;
  you: boolean;
  twin: boolean;
  macs: string[] | null;
  enrollments: { name: string; device_id: string }[] | null;
  leases: string[] | null;
  signed_in: number;
  counted: boolean;
  leave_no_mac: boolean;
  last_seen: string;
};
export type PeopleShown = {
  requests: PeopleRequest[] | null;
  forgets: ForgetRequest[] | null;
  people: PersonShown[] | null;
  record: RecordShownLine[] | null;
};
export type PersonToken = {
  id: number;
  name: string;
  expired: boolean;
  expires: string;
  last_used: string;
  address: string;
};
export type PersonMacSignIn = { id: number; model: string; since: string; reports: string };
export type PersonOpened = PersonShown & {
  lend: boolean;
  blocked_at: string;
  blocked_by: string;
  blocked_reason: string;
  may_block: boolean;
  block_sentence: string;
  leaves_team: string;
  tokens: PersonToken[] | null;
  macs_signed_in: PersonMacSignIn[] | null;
  end_all: string;
  forget: string;
  forget_why: string;
  record: RecordShownLine[] | null;
  lease_record: RecordShownLine[] | null;
  lends: number;
  cap: number;
  join_command: string;
};

// Who the viewer is (GET /api/me, pull request 206).
export type MeAnswer = {
  signed_in: boolean;
  person: { account_id: number; handle: string } | null;
  role: string;
  marks: { m_team: boolean; leave_to_lend: boolean; volunteer: boolean };
  sections: { name: string; pages: string[] | null }[] | null;
  leases: { mac: string; holder: string; expires: string; extended: boolean; job?: string }[] | null;
  macs: { name: string; may: string[] | null }[] | null;
};

// Builds and package sets (GET /api/builds*, GET /api/sets*).
export type Source = { input: string; repo: string; ref?: string; sha: string };
export type BuildFile = { name: string; sha256: string; size: number };
export type Build = {
  id: string;
  kind?: string;
  key: string;
  source: Source;
  device?: string;
  config_sha: string;
  config_name?: string;
  recipe?: string;
  recipe_dir?: string;
  pkgrel?: string;
  files?: BuildFile[];
  state: string;
  stage?: string;
  progress?: number;
  eta_sec?: number;
  release?: string;
  artifact?: string;
  size?: number;
  error?: string;
  builder?: string;
  asked_by?: string;
  asked_by_id?: number;
  by_team?: boolean;
  reused?: boolean;
  created: string;
  started: string;
  updated: string;
  seconds?: number;
  log_lines: number;
};
export type SetItem = {
  package: string;
  source: string;
  ref: string;
  version?: string;
  sha256?: string;
  file?: string;
};
export type PackageSet = {
  name: string;
  created_by: string;
  created: string;
  captured_from?: string;
  release?: string;
  manifest_sha256?: string;
  items: SetItem[] | null;
};

// Releases as labd keeps them (GET /api/installed): what Promotion is sent.
export type ReleaseMac = {
  mac: string;
  device_id?: string;
  board: string;
  configuration: string;
  runs: number;
  latest_run?: string;
  latest_outcome?: string;
  passed_run?: string;
};
export type Release = {
  name: string;
  state: string;
  macs: ReleaseMac[] | null;
};
export type ReleaseAnswer = { confirm?: string; warnings?: string[] };
export type PromotionAsked = { confirm: string; warnings: string[] | null };
export type PromotionDone = { job: string; known_good: string; log: string; promoted: string; warnings: string[] | null };

// Releases as their page shows them (GET /api/releases, pull request 206).
export type StateBadge = { Class: string; Words: string };
export type ReleaseMacRow = {
  ID: string;
  Mac: string;
  Configuration: string;
  Run: string;
  RunPath: string;
  RunWords: string;
  RunOutcome: string;
  Runs: number;
  Promoted: string;
  Mark: string;
  PromoteAction: string;
  Never: string;
};
export type ReleaseOpen = {
  Kernel: string;
  Packages: { name: string; version: string }[] | null;
  ApprovedBy: string[] | null;
  Coverage: string;
  Macs: ReleaseMacRow[] | null;
  Warnings: string[] | null;
  History: { State: StateBadge; By: string; When: string; Note: string }[] | null;
  VerdictAction: string;
  Record: boolean;
  Change: boolean;
  Told: string;
  Asking: unknown;
};
export type ReleaseRow = {
  Name: string;
  Path: string;
  FrozenBy: string;
  FrozenAt: string;
  State: StateBadge;
  StateDay: string;
  Coverage: string;
  Promoted: string;
  Sets: { Name: string; Path: string }[] | null;
  Open: ReleaseOpen | null;
};
export type ReleasesData = { Refused: string; Rows: ReleaseRow[] | null };

// Candidate sets (GET /api/candidates*, pull request 206).
export type CandidateRow = {
  Name: string;
  Href: string;
  Verdict: string;
  Words: string;
  Lab: string;
  Latest: string;
  Runs: number;
  Verified: number;
  Models: string;
};
export type CandidateBuildRow = {
  BuildID: string;
  Set: string;
  SetSource: string;
  Label: string;
  Words: string;
  Href: string;
  Runtime: string;
  Built: string;
  Kernel: string;
  Boot: string;
  SetHref: string;
  Latest: string;
  Runs: number;
  Verified: number;
  Models: string;
  Tools: string;
};
export type CandidatesPage = { Sets: CandidateRow[] | null; Builds: CandidateBuildRow[] | null };
export type FindingView = {
  State: string;
  Badge: { State: string; Label: string };
  Model: string;
  Label: string;
  FeatureHref: string;
  FeatureName: string;
  Summary: string;
};
export type CellView = {
  Class: string;
  Title: string;
  Feature: string;
  State: string;
  Verified: string;
  Kernels: string;
  TestedAt: string;
  Link: string;
  Glyph: string;
  Tip: unknown;
};
export type MatrixRowView = {
  Summary: boolean;
  History: boolean;
  Board: string;
  Stack: string;
  Version: string;
  BuildID: string;
  Href: string;
  Name: string;
  Meta: string;
  Build: string;
  ToggleID: string;
  Builds: number;
  Cells: CellView[] | null;
};
export type MatrixView = {
  Grouped: boolean;
  Features: { ID: string; Name: string; Layer: string; LayerWords: string; Href: string }[] | null;
  Groups: { Row: MatrixRowView; HistoryID: string; Builds: MatrixRowView[] | null }[] | null;
};
export type LegendView = { States: { State: string; Glyph: string; Words: string }[] | null; Works: string; Agreement: number };
export type BuildView = {
  Label: string;
  Words: string;
  Href: string;
  MatchedSet: string;
  SetHref: string;
  SetPage: string;
  Runtime: string;
  Release: string;
  Extras: string[] | null;
};
export type RunView = {
  PublicID: string;
  Uploaded: string;
  Href: string;
  Model: string;
  Label: string;
  Kernel: string;
  BuildID: string;
  Build: BuildView | null;
  Counts: { Pass: number; Fail: number; Gap: number; Skip: number };
  Verified: boolean;
  Mac: { handle?: string; state: string; words: string } | null;
};
export type CandidatePage = {
  Name: string;
  Runs: string;
  VerifiedRuns: string;
  Verdict: string;
  Words: string;
  Lab: string;
  Failures: FindingView[] | null;
  Partials: FindingView[] | null;
  Tested: boolean;
  Matrix: MatrixView;
  Legend: LegendView;
  Reports: RunView[] | null;
  Matched: RunView[] | null;
};

// The boot form (GET /api/boot, pull request 206) and what it queues (POST /api/jobs).
export type BootData = {
  Mac: string;
  Kernel: string;
  SHA: string;
  Source: string;
  Cmdline: string;
  Scripts: string;
  Timeout: string;
  Tests: string[] | null;
  ScriptsGUI: boolean;
  Flash: string;
  Maintainer: boolean;
  Admin: boolean;
  MaySource: boolean;
  MayCrash: boolean;
  Macs: { Name: string; About: string; Chosen: boolean }[] | null;
  NotOffered: string;
  Unchosen: boolean;
  GuideMac: string;
  Offered: { Name: string; About: string; Checked: boolean }[] | null;
  BuildsClosed: string;
  CrashSentence: string;
};
export type TestSpec = { name: string; builtin?: string; script?: string; gui?: boolean };
export type JobSpec = {
  device: string;
  kernel?: string;
  source?: string;
  cmdline?: string;
  tests?: TestSpec[];
  boot_timeout_sec?: number;
  crash?: string;
  holder?: string;
};
export type Job = { id: string };
