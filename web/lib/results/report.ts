import type { Schemas } from "@/lib/labd/contract";
import { coreSummary } from "./cores";
import { handleWords, stateWords } from "./states";
import type { Counts, MacHandle, ReportCheckDocument, ReportDocument, ReportShown, ReportsExport } from "./types";

// The older played uploads have no catalogue. Only the fixture path
// interprets them. For connected pages labd supplies each result below.
const omarchyPackages = ["omarchy", "omarchy-dev", "omarchy-mac"];

const outcomeStates: Record<string, string> = {
  works: "works",
  fails: "fails",
  "not-in-aurora": "missing",
  "not-in-asahi": "missing",
  "not-in-omarchy": "missing",
  "not-applicable": "not-applicable",
  "unknown-hardware": "unknown",
  "not-tested": "not-tested",
};

export function stateOfOutcome(outcome: string): string {
  return outcomeStates[outcome] ?? "unknown";
}

// A failure the catalogue expects on this Mac: not yet supported, or no
// such hardware.
export function expectedGap(check: ReportCheckDocument): boolean {
  const outcome = check.classification?.outcome ?? "";
  return check.status === "fail" && ["not-in-aurora", "not-in-asahi", "not-in-omarchy", "not-applicable"].includes(outcome);
}

// A run's checks by result; confirmed leaves out the answers given by a
// bare Enter, as labd's confirmed-only lists do.
export function counts(doc: ReportDocument, confirmed = false): Counts {
  const out: Counts = { Pass: 0, Fail: 0, Gap: 0, Skip: 0 };
  for (const check of doc.checks ?? []) {
    if (confirmed && check.answered_by_default) continue;
    if (expectedGap(check)) out.Gap++;
    else if (check.status === "pass") out.Pass++;
    else if (check.status === "fail") out.Fail++;
    else if (check.status === "skip") out.Skip++;
  }
  return out;
}

export const shortModel = (doc: ReportDocument) => (doc.machine?.model ?? "").replace(/^Apple /, "");

export function stackWords(doc: ReportDocument): string {
  const stack = doc.system?.stack ?? "";
  return stack === "legacy-omarchy-mac" ? "legacy omarchy-mac" : stack;
}

// The version of Omarchy the run is on, as its package names it; a
// reference run names its distro.
export function omarchyVersion(doc: ReportDocument): string {
  if (doc.system?.stack === "reference") return doc.system?.distro ?? "";
  for (const name of omarchyPackages) {
    const found = doc.system?.packages?.find((p) => p.name === name);
    if (found) return found.version;
  }
  return "unknown";
}

export function handleOf(handle: string | null, state: string): MacHandle {
  return { handle: handle ?? undefined, state, words: handleWords(state) };
}

// "2026-12-18T09:12:00Z" as the lab's pages write it: "2026-12-18 09:12 UTC".
export function uploaded(at: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(at);
  return m ? `${m[1]} ${m[2]} UTC` : at;
}

export type CheckView = {
  id: string;
  status: string;
  statusLabel: string;
  regression?: Schemas["RegressionView"] | null;
  issue?: Schemas["IssueView"] | null;
  outcome?: { words?: string; href?: string; key: string; state: string; unconfirmed: boolean; feature: string; layer: string };
  score?: { compare?: string; value: string; unit: string; tool: string; suite: string };
  evidence: string;
};

export type ReportView = {
  id: string;
  title: string;
  model: string;
  board: string;
  verified: boolean;
  hidden: boolean;
  byLab: boolean;
  tool: string;
  machine: { label: string; value: string; href?: string }[];
  build?: Schemas["BuildView"] | null;
  mac: MacHandle | null;
  counts: Counts;
  unattended: boolean;
  packages: { name: string; version: string }[];
  sections: { name: string; checks: CheckView[] }[];
  inventory?: {
    nodes?: { total: number; bound: number; none: number; containers: number; disabled: number; unclaimed: number };
    unknown: { compatible: string; nodes: string; outcome: string }[];
    known: { compatible: string; nodes: string; outcome: string; feature: string; layer: string }[];
    config?: { options: string; reference: string; listed: string; differences: { option: string; asahi: string; kernel: string }[] };
  };
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function coreRow(value: string) {
  return value ? [{ label: "cores", value }] : [];
}

export function reportView(shown: ReportShown): ReportView {
  const doc = shown.report;
  const m = doc.machine ?? {};
  const s = doc.system ?? {};
  const build = shown.build;
  const machine = [
    { label: "chip", value: `${m.chip ?? ""} (${m.soc ?? ""}, board ${m.board ?? ""})` },
    ...coreRow(coreSummary({ CPUCores: m.cpu_cores, GPUCores: m.gpu_cores })),
    ...(m.storage ? [{ label: "SSD", value: m.storage }] : []),
    { label: "kernel", value: m.kernel ?? "" },
    { label: "stack", value: `${stackWords(doc)} ${omarchyVersion(doc)}${s.candidate_set ? `, candidate set ${s.candidate_set}` : ""}` },
    // The build as labd words it, and the reports of the same build.
    build
      ? { label: "build", value: build.words || build.label, href: `/reports?build=${encodeURIComponent(build.words || build.label)}` }
      : { label: "build", value: "–" },
    ...(build?.candidate_set ? [{ label: "candidate set", value: build.candidate_set, href: `/candidates/${encodeURIComponent(build.candidate_set)}` }] : []),
    ...(build?.image && Object.keys(build.image).length
      ? [{ label: "image", value: Object.entries(build.image).map(([k, v]) => `${k} ${v}`).join(", ") }]
      : []),
    // When the image was built, as its record says; a package's stamp is not that.
    ...(build?.image?.built ? [{ label: "built", value: build.image.built }] : []),
    { label: "system", value: `${s.distro ?? ""}, ${s.boot_loader ?? ""}, encryption ${s.encryption ?? ""}` },
    { label: "tool", value: `${doc.tool?.name ?? ""} ${doc.tool?.version ?? ""}`.trim() },
    { label: "catalogue", value: `feature catalogue v${doc.catalogue_version ?? ""}` },
    { label: "uploaded", value: uploaded(shown.uploaded_at) },
  ];

  const sections: ReportView["sections"] = [];
  for (const check of doc.checks ?? []) {
    const name = check.id.split(".")[0];
    let section = sections.find((x) => x.name === name);
    if (!section) sections.push((section = { name, checks: [] }));
    const gap = expectedGap(check);
    const c = check.classification;
    section.checks.push({
      id: check.id,
      status: gap ? "gap" : check.status,
      statusLabel: gap ? (c?.outcome === "not-applicable" ? "N/A" : "GAP") : check.status.toUpperCase(),
      outcome: c
        ? {
            key: c.outcome,
            state: stateOfOutcome(c.outcome),
            unconfirmed: Boolean(check.answered_by_default),
            feature: c.feature ?? "",
            layer: c.layer ?? "",
          }
        : undefined,
      score: check.score
        ? {
            value: String(check.score.value),
            unit: check.score.unit ?? "",
            tool: check.score.tool ?? "",
            suite: check.score.suite ?? "",
          }
        : undefined,
      evidence: (check.evidence ?? []).join("\n"),
    });
  }

  return {
    id: shown.id,
    title: `${shortModel(doc)} report`,
    model: m.model ?? "",
    board: m.board ?? "",
    verified: shown.verified,
    hidden: shown.hidden,
    byLab: shown.by_lab,
    tool: doc.tool?.name === "lab" ? "lab test" : "omarchy-m-test",
    machine,
    mac: handleOf(shown.mac_handle, shown.mac_handle_state),
    counts: counts(doc),
    unattended: doc.unattended === true,
    packages: s.packages ?? [],
    sections,
    inventory: inventoryOf(doc),
  };
}

function inventoryOf(doc: ReportDocument): ReportView["inventory"] {
  const inv = doc.inventory;
  if (!inv) return undefined;
  const out: NonNullable<ReportView["inventory"]> = { unknown: [], known: [] };
  if (inv.nodes) {
    const states: Record<string, number> = {};
    let total = 0;
    for (const node of inv.nodes) {
      const state = node.status === "okay" ? (node.driver ?? "") : "disabled";
      states[state] = (states[state] ?? 0) + node.count;
      total += node.count;
    }
    let unclaimed = 0;
    for (const entry of inv.unclaimed ?? []) {
      unclaimed += entry.count;
      const e = { compatible: entry.compatible, nodes: plural(entry.count, "node") };
      if (entry.outcome === "unknown-hardware") out.unknown.push({ ...e, outcome: stateWords.unknown });
      else out.known.push({ ...e, outcome: entry.outcome, feature: entry.feature ?? "", layer: entry.layer ?? "" });
    }
    out.nodes = {
      total,
      bound: states.bound ?? 0,
      none: states.none ?? 0,
      disabled: states.disabled ?? 0,
      containers: Math.max(0, (states.unbound ?? 0) - unclaimed),
      unclaimed,
    };
  }
  if (inv.kernel_config) {
    const differences = inv.kernel_config.differences ?? [];
    const omitted = inv.kernel_config.omitted ?? 0;
    out.config = {
      options: plural(differences.length + omitted, "option"),
      reference: inv.kernel_config.reference ?? "",
      listed: omitted > 0 ? ` (the first ${differences.length} are listed)` : "",
      differences,
    };
  }
  return out;
}

export type ListedRun = {
  id: string;
  uploaded: string;
  model: string;
  label: string;
  build: string;
  // The build as labd's build filter takes it: runtime variants can share
  // a label.
  buildWords: string;
  kernel: string;
  counts: Counts;
  mac: MacHandle;
};

// The public list, newest first, as reports.json gives it. Under the
// confirmed-only filter a run's counts leave out the answers given by
// default.
export function listed(exported: ReportsExport): ListedRun[] {
  const confirmed = exported.filters?.confirmed === "1";
  return [...exported.reports]
    .sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))
    .map((r) => ({
      id: r.id,
      uploaded: uploaded(r.uploaded_at),
      model: shortModel(r.report),
      label: `${stackWords(r.report)} ${omarchyVersion(r.report)}`,
      build: r.build?.label ?? "",
      buildWords: r.build?.words ?? "",
      kernel: r.report.machine?.kernel ?? "",
      counts: counts(r.report, confirmed),
      mac: handleOf(r.mac_handle, r.mac_handle_state),
    }));
}

// Keep the catalogue's words and links together, including the earlier
// Verified run behind a regression and any issue labd offers the viewer.
export function catalogueReport(page: Schemas["ReportPage"]): ReportView {
  const inv = page.Inventory;
  const config = inv?.Config;
  return {
    id: page.PublicID, title: page.Title, model: page.Model, board: page.Board,
    verified: page.Verified, hidden: page.Hidden, byLab: page.ByLab, unattended: page.Unattended,
    tool: page.ToolName === "lab" ? "lab test" : page.ToolName,
    mac: page.Mac, counts: page.Counts, build: page.Build,
    machine: [
      { label: "chip", value: `${page.Chip} (${page.SoC}, board ${page.Board})` },
      ...coreRow(coreSummary(page)),
      ...(page.Storage ? [{ label: "SSD", value: page.Storage }] : []),
      { label: "kernel", value: page.Kernel },
      { label: "stack", value: page.Stack },
      ...(page.CandidateSet ? [{ label: "candidate set", value: page.CandidateSet, href: page.CandidateHref }] : []),
      ...(page.Image ? [{ label: "image", value: page.Image }] : []),
      { label: "system", value: `${page.Distro}, ${page.BootLoader}, encryption ${page.Encryption}` },
      { label: "tool", value: `${page.ToolName} ${page.ToolVersion}` },
      { label: "catalogue", value: `feature catalogue v${page.CatalogueVersion}` },
      { label: "uploaded", value: page.Uploaded },
    ],
    packages: (page.Packages ?? []).map((p) => ({ name: p.Name, version: p.Version })),
    sections: (page.Sections ?? []).map((section) => ({
      name: section.Name,
      checks: (section.Checks ?? []).map((c) => ({
        id: c.ID, status: c.StatusClass, statusLabel: c.StatusLabel, evidence: c.Evidence,
        regression: c.Regression, issue: c.Issue,
        outcome: c.Classified ? {
          key: c.Outcome, state: c.State, words: c.OutcomeWords, unconfirmed: c.Unconfirmed,
          feature: c.Feature, href: c.FeatureHref, layer: c.Layer,
        } : undefined,
        score: c.Score ? {
          value: c.Score.Value, unit: c.Score.Unit, tool: c.Score.Tool, suite: c.Score.Suite, compare: c.Score.Compare,
        } : undefined,
      })),
    })),
    inventory: inv ? {
      nodes: inv.HasNodes ? {
        total: inv.Nodes, bound: inv.Bound, none: inv.None, containers: inv.Containers,
        disabled: inv.Disabled, unclaimed: inv.Unclaimed,
      } : undefined,
      unknown: (inv.Unknown ?? []).map((u) => ({ compatible: u.Compatible, nodes: u.Nodes, outcome: u.OutcomeWords })),
      known: (inv.Known ?? []).map((k) => ({
        compatible: k.Compatible, nodes: k.Nodes, outcome: k.OutcomeWords, feature: k.Feature, layer: k.Layer,
      })),
      config: config ? {
        options: config.Options, reference: config.Reference, listed: config.Listed,
        differences: (config.Differences ?? []).map((d) => ({ option: d.Option, asahi: d.Asahi, kernel: d.Kernel })),
      } : undefined,
    } : undefined,
  };
}
