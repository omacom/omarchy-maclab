import { handleWords } from "./states";
import type { Counts, MacHandle, ReportCheckDocument, ReportDocument, ReportShown, ReportsExport } from "./types";

// A report's page and the public list, from the report as it was uploaded
// (GET /api/reports/{id}, GET /api/v1/reports.json). What labd's own page
// adds from the feature catalogue (an outcome's words, a feature's name, a
// regression's link, a Maintainer's issue links) these answers do not
// carry: the page names the outcome by the lab's colour code and the
// feature by its id.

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
  outcome?: { key: string; state: string; unconfirmed: boolean; feature: string; layer: string };
  score?: { value: string; unit: string; tool: string; suite: string };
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
  mac: MacHandle;
  counts: Counts;
  unattended: boolean;
  packages: { name: string; version: string }[];
  sections: { name: string; checks: CheckView[] }[];
  inventory?: {
    nodes?: { total: number; bound: number; none: number; containers: number; disabled: number; unclaimed: number };
    unknown: { compatible: string; nodes: string }[];
    known: { compatible: string; nodes: string; outcome: string; feature: string; layer: string }[];
    config?: { options: string; reference: string; listed: string; differences: { option: string; asahi: string; kernel: string }[] };
  };
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function reportView(shown: ReportShown): ReportView {
  const doc = shown.report;
  const m = doc.machine ?? {};
  const s = doc.system ?? {};
  const build = shown.build;
  const machine = [
    { label: "chip", value: `${m.chip ?? ""} (${m.soc ?? ""}, board ${m.board ?? ""})` },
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
      if (entry.outcome === "unknown-hardware") out.unknown.push(e);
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
