// Performance as labd answers it. These give way to the types the web's
// labd client generates from the contract (ticket 143).

// GET /api/v1/performance.json (PerfExport in api/openapi.yaml): Omarchy
// against macOS per Configuration, for one set and Release. Every figure a
// chart draws comes from here.
export type PerfCoverage = { measured: number; rows: number };

export type PerfExportMetric = {
  metric: string;
  category: string;
  unit: string;
  higher_is_better: boolean;
  capacity?: number;
  macs: number;
  omarchy: number | null;
  macos: number | null;
  ratio: number | null;
  reason: string | null;
};

export type PerfExportCategory = {
  name: string;
  figure: number | null;
  coverage: PerfCoverage;
};

export type PerfExportComparison = {
  volunteer: boolean;
  macos_version: string;
  macos_build: string;
  macs_paired: number;
  coverage: PerfCoverage;
  overall: number | null;
  categories: PerfExportCategory[] | null;
  metrics: PerfExportMetric[] | null;
};

export type PerfExportConfig = {
  board: string;
  name: string;
  chip: string;
  cpu_cores: number;
  gpu_cores: number;
  headline: PerfExportComparison | null;
  volunteers?: PerfExportComparison;
};

export type PerfExport = {
  set: string;
  release: { kernel: string; verdict: string } | null;
  volunteers: boolean;
  configurations: PerfExportConfig[] | null;
};

// What the Performance pages show besides the figures: the pickers, the
// chip families, the biggest gaps and a Configuration's facts. Not in
// api/openapi.yaml yet: ticket 174 adds GET /api/performance and
// /api/performance/{board}/{cores}, which answer the Go pages' view models
// (page_performance.go's perfPage and perfConfigPage). The members here are
// the ones the web reads of them.
export type PerfFigureView = { Has: boolean; Text: string; Colour: string; Width: string; Trend: string };

export type PerfOption = { Value: string; Label: string; Selected: boolean };

export type PerfPickerView = { Sets: PerfOption[] | null; Releases: PerfOption[] | null; Volunteers: boolean };

export type PerfRelease = { key: string; kernel: string; verdict: string };

export type PerfGapView = {
  Category: string;
  Name: string;
  Where: string;
  WhereHref: string;
  API: string;
  Of: string;
  Figure: PerfFigureView;
  Reason: string;
  Trend: string;
};

export type PerfConfigRowView = {
  Name: string;
  Board: string;
  Cores: string;
  Href: string;
  Kinds: string;
  SSD: string;
  MacOS: string;
  VolunteerOnly: boolean;
  Measured: boolean;
  Waiting: string;
  LendHref: string;
  Lend: string;
};

export type PerfFamilyView = { Name: string; Count: string; Open: boolean; Rows: PerfConfigRowView[] | null };

export type PerfPage = {
  Picker: PerfPickerView;
  Release: PerfRelease | null;
  Categories: string[] | null;
  Gaps: PerfGapView[] | null;
  MoreGaps: number;
  Families: PerfFamilyView[] | null;
  DataHref: string;
};

export type PerfCohortView = { Version: string; Build: string; Measured: string; Macs: string; Note: string };

// A line of a category's section on a Configuration's page: what labd calls
// the row, its unit, its SSD group, and its "API differs" words. Key, the
// row's metric@capacity (rowKey), is not in #174's view model: the web needs
// it to join a line to its row, so labd's line should carry it.
export type PerfLineView = { Key: string; Group: string; Name: string; Unit: string; API: string };

export type PerfSectionView = { ID: string; Name: string; Lines: PerfLineView[] | null };

export type PerfConfigPage = {
  Name: string;
  Board: string;
  Cores: string;
  Chip: string;
  ModelHref: string;
  Picker: PerfPickerView;
  Kinds: string;
  SSD: string;
  VolunteerHeadline: boolean;
  Comparison: PerfCohortView | null;
  Older: PerfCohortView[] | null;
  Release: PerfRelease | null;
  MacOS: string;
  Gaps: PerfGapView[] | null;
  MoreGaps: number;
  // labd's lines, a section per category, in its rows' order.
  Sections: PerfSectionView[] | null;
  Packages: string[] | null;
  Stacks: { Kernel: string; Versions: string[] | null }[] | null;
  OmarchyOnly: { Name: string; Unit: string; Cells: { Value: string; Change: string; Current: boolean }[] | null }[] | null;
  DataHref: string;
};

// Each Mac against macOS on each Release, for M team and up. No route of
// labd answers this yet: it is shaped as PerfExportComparison, one per Mac
// and Release, with the Mac's name and kind.
export type MacPerf = {
  release: string;
  name: string;
  kind: string;
  board: string;
  cpu_cores: number;
  gpu_cores: number;
  macos_version: string;
  coverage: PerfCoverage;
  overall: number | null;
};
