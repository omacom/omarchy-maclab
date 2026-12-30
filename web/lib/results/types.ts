import type { Schemas } from "@/lib/labd/contract";

export type AuroraExport = Schemas["AuroraExport"];
export type MacHandle = Schemas["MacHandle"];
export type ReportListed = Schemas["ReportListed"];
export type TipView = Schemas["TipView"];
export type CellView = Schemas["CellView"];
export type LegendView = Schemas["LegendView"];
export type FilterBarView = Schemas["FilterBarView"];
export type MatrixRowView = Schemas["MatrixRowView"];
export type MatrixView = Schemas["MatrixView"];
export type MatrixPage = Schemas["MatrixPage"];
export type ModelsPage = Schemas["ModelsPage"];
export type BuildView = Schemas["BuildView"];
export type Counts = Schemas["Counts"];
export type RunView = Schemas["RunView"];
export type ModelPage = Schemas["ModelPage"];
export type FeatureResult = Schemas["FeatureResult"];
export type FeaturesPage = Schemas["FeaturesPage"];
export type FeaturePage = Schemas["FeaturePage"];
export type IssueView = Schemas["IssueView"];
export type RunLinksView = Schemas["RunLinksView"];
export type CatalogueGapsView = Schemas["CatalogueGapsView"];
export type GapsPage = Schemas["GapsPage"];
export type DataPage = Schemas["DataPage"];
export type ComparesPage = Schemas["ComparesPage"];
export type ComparePage = Schemas["ComparePage"];

// Only the older played uploads need the contents of the opaque report
// document. Connected pages read labd's typed ReportPage and ReportsPage.
export type ReportDocument = {
  tool?: { name?: string; version?: string };
  catalogue_version?: number;
  machine?: { model?: string; board?: string; soc?: string; chip?: string; kernel?: string; storage?: string; cpu_cores?: number; gpu_cores?: number };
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

export type ReportShown = Schemas["ReportShown"] & { report: ReportDocument };
type Export = Schemas["ReportsExport"];
export type ReportsExport = Pick<Export, "filters" | "catalogue_version" | "generated_at" | "license"> & {
  reports: (Export["reports"][number] & { report: ReportDocument })[];
};
