import type { Schemas } from "@/lib/labd/contract";

// A write labd asks twice about: the sentence to confirm, then done.
export type FormAsked = { confirm: string };
export type FormDone = { done: boolean };

export type RecordShownLine = Schemas["RecordShownLine"];
export type PeopleRequest = Schemas["PeopleRequest"];
export type ForgetRequest = Schemas["ForgetRequest"];
export type PersonShown = Schemas["PersonShown"];
export type PeopleShown = Schemas["PeopleShown"];
export type PersonToken = Schemas["PersonToken"];
export type PersonMacSignIn = Schemas["PersonMacSignIn"];
export type PersonOpened = Schemas["PersonOpened"];
export type MeAnswer = Schemas["MeAnswer"];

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
