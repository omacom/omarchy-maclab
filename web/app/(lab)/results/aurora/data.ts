import { callLabd } from "@/lib/labd/client";
import type { Schemas } from "@/lib/labd/contract";
import { fixture, played, type Search } from "@/lib/results/played";
import { read } from "@/lib/results/read";
import { stateWords } from "@/lib/results/states";

export async function load(search: Search): Promise<Schemas["AuroraPage"] | null> {
  const p = await played(search);
  if (!p) return read("/results/aurora", (viewer, from) => callLabd(viewer, "GET /api/aurora", {}, from));
  const page = await fixture<Schemas["AuroraExport"]>("aurora", p.state === "empty" ? "empty" : "default");
  if (!page) return null;
  return {
    Empty: !page.chips.length, Untested: page.untested_chips.join(", "), Package: "linux-aurora",
    SourceURL: page.sources.aurora.url, SourceTitle: page.sources.aurora.title, Note: page.sources.aurora.note,
    Version: page.catalogue_version,
    Chips: page.chips.map((chip) => ({
      Key: chip.chip, Name: chip.name,
      Line: `${chip.machines} Verified machines, ${chip.runs} runs: ${chip.models.join(", ")}. Aurora ${chip.aurora_versions.join(", ")}.`,
      Rows: page.features.flatMap((f) => {
        const cell = chip.cells[f.id];
        if (!cell) return [];
        const Machines = Object.entries(cell.tester_machines).map(([state, n]) => `${n} ${stateWords[state] ?? state}`).join(", ");
        return [{
          Chip: chip.chip, Feature: f.id, FeatureName: f.name, FeatureHref: `/features/${f.id}`, Layer: f.layer,
          State: cell.state, Title: Machines, Badge: { State: cell.state, Label: stateWords[cell.state] ?? cell.state },
          Tested: !!cell.reports.length, Machines, Versions: cell.aurora_versions.join(", "),
          Aurora: expected(cell.expected.aurora), Asahi: expected(cell.expected.asahi),
          Runs: { More: 0, Links: cell.reports.map((url) => {
            const id = url.split("/").at(-1) ?? "";
            return { Name: id.slice(0, 8), Href: `/reports/${id}`, Title: "" };
          }) },
        }];
      }),
    })),
  };
}

const expected = (e: { status: string; version?: string } | null) => ({
  Class: "", Words: e ? `${e.status} ${e.version ?? ""}`.trim() : "–",
});
