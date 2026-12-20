// How Builds says a build, as labd's own Builds page says it (page_builds.go):
// what was built and from where, for whose config, who asked, and its times.

import type { Build } from "@/lib/shapes";

// A time as the lab's pages give it: Brisbane's, to the minute.
export function whenDay(iso: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-AU", {
      timeZone: "Australia/Brisbane",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} AEST`;
}

// A time Go leaves at its zero means none.
export const isSet = (iso: string | undefined) => !!iso && !iso.startsWith("0001-");

export function took(seconds: number): string {
  const sec = Math.round(seconds);
  if (sec < 60) return `${sec} s`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min ${sec % 60} s`;
  return `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min`;
}

export const megabytes = (n: number) => `${Math.floor(n / 2 ** 20)} MB`;
export const short = (s: string | undefined) => (s ?? "").slice(0, 8);

export const open = (state: string) => state === "queued" || state === "running";

export type Asked = { by?: string; lab?: boolean; team?: boolean };

export function askedOf(b: Build): Asked {
  if (b.asked_by === "labd") return { lab: true };
  return { by: b.asked_by || undefined, team: b.by_team };
}

export type BuildRow = {
  id: string;
  what: string;
  source: string;
  for: string;
  asked: Asked;
  state: string;
  doing: string;
  when: string;
  took: string;
};

export function rowOf(b: Build): BuildRow {
  let what = b.release || "a kernel";
  if (b.kind === "package") {
    what = `packages from ${b.recipe_dir || `recipe ${short(b.recipe)}`}`;
    if (b.pkgrel) what += `, pkgrel ${b.pkgrel}`;
  }
  let source = "";
  if (b.source.repo) {
    source = b.source.repo.replace(/^https:\/\/github\.com\//, "");
    if (b.source.ref) source += `@${b.source.ref}`;
    if (b.source.sha) source += ` ${b.source.sha.slice(0, 12)}`;
  }
  let doing = "";
  if (b.state === "running") {
    doing = b.stage ?? "";
    if (b.progress && b.progress > 0) doing += ` ${Math.round(b.progress * 100)}%`;
  }
  return {
    id: b.id,
    what,
    source,
    for: b.device || b.config_name || "",
    asked: askedOf(b),
    state: b.state,
    doing: doing.trim(),
    when: whenDay(b.created),
    took: b.seconds && b.seconds > 0 ? took(b.seconds) : "",
  };
}

export const cancelSentence = (id: string) => `Cancel: build ${id} stops, and a job waiting for it fails`;
