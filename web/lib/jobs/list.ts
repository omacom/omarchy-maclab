// The Jobs list's filters and sort, kept in the address: ?mac=, ?state=,
// ?kind=, ?by= and ?sort=. labd answers the latest jobs the viewer sees,
// of one Mac or of all (GET /api/jobs?device=); the rest is narrowed here.

import { isDone, type JobKind, jobKind, jobKinds, jobStates } from "./job";
import type { JobSummary as Job } from "./types";

// "running" is every state but done; a state of its own names that one.
export const stateFilters = ["running", ...jobStates] as const;

export const sorts = { asked: "Newest first", "-asked": "Oldest first", mac: "Mac" } as const;
export type Sort = keyof typeof sorts;

export type Filters = {
  mac: string;
  state: string;
  kind: "" | JobKind;
  // A handle; "lab" is the lab's own jobs.
  by: string;
  sort: Sort;
};

type Params = Record<string, string | string[] | undefined>;

function one(params: Params, key: string): string {
  const v = params[key];
  return (Array.isArray(v) ? v[v.length - 1] : v) ?? "";
}

// readFilters reads the address. A value the list does not know is no
// filter at all.
export function readFilters(params: Params): Filters {
  const state = one(params, "state");
  const kind = one(params, "kind");
  const sort = one(params, "sort");
  return {
    mac: one(params, "mac"),
    state: (stateFilters as readonly string[]).includes(state) ? state : "",
    kind: kind in jobKinds ? (kind as JobKind) : "",
    by: one(params, "by").replace(/^@/, ""),
    sort: sort in sorts ? (sort as Sort) : "asked",
  };
}

// query is the address of filters, leaving out what is the default.
export function query(f: Filters): string {
  const q = new URLSearchParams();
  if (f.mac) q.set("mac", f.mac);
  if (f.state) q.set("state", f.state);
  if (f.kind) q.set("kind", f.kind);
  if (f.by) q.set("by", f.by);
  if (f.sort !== "asked") q.set("sort", f.sort);
  const s = q.toString();
  return s ? `?${s}` : "";
}

export function narrow<T extends Job>(jobs: T[], f: Filters): T[] {
  const out = jobs.filter(
    (j) =>
      (!f.mac || j.spec.device === f.mac) &&
      (!f.state || (f.state === "running" ? !isDone(j) : j.state === f.state)) &&
      (!f.kind || jobKind(j) === f.kind) &&
      (!f.by || (f.by === "lab" ? !j.maintainer : j.maintainer === f.by)),
  );
  const asked = (j: Job) => Date.parse(j.created);
  switch (f.sort) {
    case "-asked":
      return out.sort((a, b) => asked(a) - asked(b));
    case "mac":
      return out.sort((a, b) => a.spec.device.localeCompare(b.spec.device) || asked(b) - asked(a));
  }
  return out.sort((a, b) => asked(b) - asked(a));
}

// choices are the Macs and people a list's jobs name, for its pickers.
export function choices(jobs: Job[]): { macs: string[]; people: string[] } {
  const macs = new Set<string>();
  const people = new Set<string>();
  for (const j of jobs) {
    macs.add(j.spec.device);
    if (j.maintainer) people.add(j.maintainer);
  }
  return { macs: [...macs].sort(), people: [...people].sort() };
}
