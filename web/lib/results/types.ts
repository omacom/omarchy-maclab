// What labd answers the Results pages, as far as they read it. The labd
// client (#143) generates these from api/openapi.yaml; until it lands they
// are written here by hand, from the contract where it has the route and
// from the Go page's data where it has none yet (each says which).

// ── On main's contract ──────────────────────────────────────────────

export type FeatureMeta = { id: string; layer: string; name: string };

// GET /api/v1/aurora.json (AuroraExport).
export type AuroraCell = {
  aurora_versions: string[];
  expected: {
    asahi: { cell: string; status: string; note?: string; version?: string } | null;
    aurora: { status: string; evidence?: string; version?: string };
  };
  reports: string[];
  state: string;
  tester_machines: Record<string, number>;
};
export type AuroraExport = {
  catalogue_version: number;
  chips: {
    aurora_versions: string[];
    cells: Record<string, AuroraCell>;
    chip: string;
    machines: number;
    models: string[];
    name: string;
    runs: number;
    socs: string[];
  }[];
  features: FeatureMeta[];
  generated_at: string;
  license: { id: string; url: string };
  method: string;
  sources: {
    asahi: { title: string; url: string };
    aurora: { note: string; title: string; url: string };
    runs: string;
  };
  untested_chips: string[];
};

export type ReportBuild = {
  id: string;
  label: string;
  tool_version: string;
  words: string;
  candidate_set?: string;
  commit?: string;
  linux_aurora?: string;
  omarchy_mac_boot?: string;
  stamp?: string;
  image?: Record<string, string>;
};

// A report document exactly as it was uploaded (schema/report-v1).
export type ReportDocument = {
  tool?: { name?: string; version?: string };
  catalogue_version?: number;
  machine?: { model?: string; board?: string; soc?: string; chip?: string; kernel?: string; storage?: string };
  system?: {
    stack?: string;
    distro?: string;
    boot_loader?: string;
    encryption?: string;
    candidate_set?: string;
    packages?: { name: string; version: string }[];
  };
  unattended?: boolean;
  checks?: ReportCheckDocument[];
  inventory?: {
    nodes?: { compatible: string; status: string; driver?: string; count: number }[];
    unclaimed?: { compatible: string; count: number; outcome: string; feature?: string; layer?: string }[];
    kernel_config?: {
      reference?: string;
      omitted?: number;
      differences?: { option: string; asahi: string; kernel: string }[];
    };
  };
};

export type ReportCheckDocument = {
  id: string;
  status: string;
  evidence?: string[];
  answered_by_default?: boolean;
  classification?: { outcome: string; feature?: string; layer?: string };
  score?: { value: number | string; unit?: string; tool?: string; suite?: string };
};

// GET /api/v1/reports.json (ReportsExport).
export type ReportsExport = {
  catalogue_version: number;
  filters?: Record<string, string>;
  generated_at: string;
  license: { id: string; url: string };
  reports: {
    id: string;
    url: string;
    uploaded_at: string;
    build?: ReportBuild;
    mac_handle: string | null;
    mac_handle_state: string;
    report: ReportDocument;
  }[];
};

// GET /api/reports/{id} (ReportShown).
export type ReportShown = {
  id: string;
  url: string;
  uploaded_at: string;
  build?: ReportBuild;
  by_lab: boolean;
  hidden: boolean;
  verified: boolean;
  mac_handle: string | null;
  mac_handle_state: string;
  report: ReportDocument;
};

export type MacHandle = { handle?: string; state: string; words: string };

// GET /api/reports (ReportListed): a Maintainer's list.
export type ReportListed = {
  id: string;
  uploaded: string;
  model: string;
  label: string;
  build: string;
  verified: boolean;
  mac_handle: MacHandle | null;
  hidden: boolean;
  arrived: { job: string; asked: string; mac: string; queued: string } | null;
};

// POST /api/reports/{id}/delete (and the other forms that ask twice).
export type FormAnswer = { confirm: string } | { done: boolean };

// ── Not on main's contract yet: the Go page's data, as #174 answers it ──

export type TipView = {
  State: string;
  Swatch: string;
  Glyph: string;
  Meaning: string;
  Confidence: string;
  Heading: string;
  Lines: string[] | null;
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
  Tip: TipView;
};

export type Swatch = { State: string; Glyph: string; Words: string };
export type LegendView = { States: Swatch[] | null; Works: string; Agreement: number };

export type LinkView = { Name: string; Href: string };
export type OptionView = { Value: string; Words: string; Selected: boolean };
export type SelectView = { Key: string; Label: string; Options: OptionView[] | null };
export type Field = { Name: string; Value: string };
export type ChipView = { Key: string; Words: string; Href: string };

export type FilterBarView = {
  Action: string;
  Hidden: Field[] | null;
  Selects: SelectView[] | null;
  Dates: Field[] | null;
  HasCheck: boolean;
  Confirmed: boolean;
  Count: number;
  CountWords: string;
  Verb: string;
  Chips: ChipView[] | null;
  Clear: string;
  Exports: LinkView[] | null;
  NoneMatches: boolean;
};

export type FeatureHead = { ID: string; Name: string; Layer: string; LayerWords: string; Href: string };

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

export type MatrixGroup = { Row: MatrixRowView; HistoryID: string; Builds: MatrixRowView[] | null };
export type MatrixView = { Grouped: boolean; Features: FeatureHead[] | null; Groups: MatrixGroup[] | null };
export type ViewLink = { Value: string; Label: string; Href: string; Current: boolean };

// GET /api/matrix (#174): the matrix page's data.
export type MatrixPage = {
  Group: string;
  Views: ViewLink[] | null;
  Bar: FilterBarView;
  ByModel: boolean;
  Card: string;
  Empty: boolean;
  Any: boolean;
  Matrix: MatrixView;
  Legend: LegendView;
};

export type BadgeView = { State: string; Label: string };
export type LineupTested = { Board: string; Name: string; State: string; Title: string; Badge: BadgeView; Unconfirmed: boolean };
export type LineupStatusView = {
  Area: string;
  State: string;
  Source: string;
  Title: string;
  Badge: BadgeView;
  Unconfirmed: boolean;
  Note: string;
  Boards: LineupTested[] | null;
};
export type LineupBoardView = {
  Board: string;
  Name: string;
  Href: string;
  Runs: string;
  Last: string;
  Tested: boolean;
  Verified: number;
};
export type LineupRowView = {
  Name: string;
  Chip: string;
  ChipName: string;
  Boards: string;
  BoardNames: string;
  Tested: boolean;
  Statuses: LineupStatusView[] | null;
  Testing: LineupBoardView[] | null;
};
export type ModelRow = { Board: string; Href: string; Name: string; Chip: string; SoC: string; Labels: string; Reports: number };

// GET /api/models (#174).
export type ModelsPage = {
  Tested: number;
  Boards: number;
  TestedWords: string;
  Untested: string;
  Lineup: LineupRowView[] | null;
  Models: ModelRow[] | null;
  Agreement: number;
};

export type ExpectedView = { Class: string; Words: string };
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
export type Counts = { Pass: number; Fail: number; Gap: number; Skip: number };
export type RunView = {
  PublicID: string;
  Uploaded: string;
  Href: string;
  Model: string;
  Label: string;
  Kernel: string;
  BuildID: string;
  Build: BuildView | null;
  Counts: Counts;
  Verified: boolean;
  Mac: MacHandle | null;
};
export type ModelFeature = {
  ID: string;
  Name: string;
  Layer: string;
  Href: string;
  Expected: ExpectedView[] | null;
  Cells: CellView[] | null;
};
export type ScoreRowView = {
  Benchmark: string;
  BenchmarkName: string;
  Suite: string;
  Label: string;
  Share: string;
  Score: string;
  ScoreHref: string;
  Unit: string;
  Machines: number;
  Tools: string;
};
export type PerfModelLink = {
  Cores: string;
  Href: string;
  Of: string;
  Overall: { Has: boolean; Text: string; Colour: string };
};

// GET /api/models/{board} (#174).
export type ModelPage = {
  Name: string;
  Chip: string;
  Generation: string;
  SoC: string;
  Board: string;
  Configurations: { N: number; Label: string }[] | null;
  Features: ModelFeature[] | null;
  Legend: LegendView;
  Scores: ScoreRowView[] | null;
  Performance: PerfModelLink[] | null;
  PerformanceHref: string;
  Reports: RunView[] | null;
};

export type FeatureResult = {
  Board: string;
  BuildID: string;
  Class: string;
  Href: string;
  Details: string;
  Glyph: string;
  Tip: TipView;
};
export type FeatureRow = { ID: string; Name: string; Href: string; Checks: string; Results: FeatureResult[] | null };

// GET /api/features (#174).
export type FeaturesPage = {
  Version: number;
  Bar: FilterBarView;
  NoneMatches: boolean;
  Layers: { Layer: string; Title: string; Features: FeatureRow[] | null }[] | null;
  Legend: LegendView;
};

export type FeatureBuild = {
  Board: string;
  Stack: string;
  BuildID: string;
  Version: string;
  Build: string;
  Cell: CellView;
  Words: string;
  Day: string;
  Href: string;
};
export type FeatureSummary = {
  Board: string;
  Stack: string;
  StackWords: string;
  Name: string;
  Href: string;
  HistoryID: string;
  Cell: CellView;
  Words: string;
  Day: string;
  DayHref: string;
  DayTitle: string;
  Builds: FeatureBuild[] | null;
};

// GET /api/features/{id} (#174).
export type FeaturePage = {
  ID: string;
  Name: string;
  Layer: string;
  LayerWords: string;
  BuildsOn: string;
  BuildsOnHref: string;
  Note: string;
  Bar: FilterBarView;
  Any: boolean;
  Results: FeatureSummary[] | null;
  Legend: LegendView;
  Checks: string[] | null;
  Chips: { Key: string; Name: string; Expected: ExpectedView[] | null }[] | null;
  PerBoard: string;
};

export type IssueView = { Repo: string; URL: string; Title: string };
export type RunLinksView = { Links: { Name: string; Href: string; Title: string }[] | null; More: number };

export type RegressionRow = {
  Feature: string;
  FeatureHref: string;
  FeatureName: string;
  Layer: string;
  Board: string;
  BoardHref: string;
  Model: string;
  Stack: string;
  On: string;
  PassHref: string;
  PassWords: string;
  Runs: RunLinksView;
  Issue: IssueView | null;
};
export type GapRow = {
  Outcome: string;
  Feature: string;
  FeatureHref: string;
  FeatureName: string;
  Chip: string;
  SoC: string;
  Models: string;
  Runs: RunLinksView;
  Issue: IssueView | null;
};
export type UnclaimedRow = {
  Compatible: string;
  Outcome: string;
  FeatureHref: string;
  FeatureName: string;
  What: string;
  Chips: string;
  Models: string;
  Machines: number;
  Runs: RunLinksView;
  Issue: IssueView | null;
};
export type CatalogueGapsView = {
  Issues: boolean;
  Gaps: { Feature: string; Href: string; Name: string; Layer: string; Chips: string; Issue: IssueView | null }[] | null;
};

// GET /api/gaps (#174).
export type GapsPage = {
  Issues: boolean;
  Regressions: RegressionRow[] | null;
  Reported: { Outcome: string; Title: string; Gaps: GapRow[] | null }[] | null;
  Unclaimed: UnclaimedRow[] | null;
  Missing: CatalogueGapsView;
  Unverified: CatalogueGapsView;
};

// GET /api/data (#174).
export type DataPage = { LicenseURL: string; Schema: number; UploadsPerHour: number };

export type ComparesRow = {
  ID: string;
  Mac: string;
  Before: string;
  After: string;
  Tier: string;
  MacOS: boolean;
  Hands: boolean;
  State: string;
  StateClass: string;
  Verdicts: string;
  Published: string;
  Href: string;
  When: string;
};

// GET /api/compares (#174): Maintainers'.
export type ComparesPage = { Compares: ComparesRow[] | null };

export type CompareRowView = {
  Name: string;
  Unit: string;
  A: string;
  B: string;
  Delta: string;
  Verdict: string;
  Class: string;
  Tolerance: string;
  Note: string;
  MacOS: string;
  MacOSDelta: string;
  MacOSVerdict: string;
  MacOSClass: string;
  MacOSNote: string;
};
export type CompareSideView = {
  Side: string;
  Set: string;
  Boot: string;
  Kernel: string;
  BootIn: string;
  GPUFirmware: string;
  SIO: string;
  Thunderbolt: string;
  FailedUnits: string;
  OMT: string;
  Error: string;
  Journal: string;
  Packages: { name: string; version: string; sha256: string }[] | null;
};
export type CompareView = {
  ID: string;
  Before: string;
  After: string;
  Tier: string;
  Bench: string;
  Sides: CompareSideView[] | null;
  Rows: CompareRowView[] | null;
  MacOS: boolean;
  Checks: { id: string; a: string; b: string; change: string; note?: string }[] | null;
  Regressed: number;
  Fixed: number;
  Published: string;
  Hands: string;
  CanPublish: boolean;
  Waiting: boolean;
};

// GET /api/compares/{id} (#174).
export type ComparePage = { Mac: string; C: CompareView | null };
