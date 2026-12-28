// What a Performance page is asked for, kept in the address as labd's pages
// keep it: ?set=, ?release=, ?volunteers=false, and on a Configuration's page
// ?metric= and ?older=1. What is the default is left out.

export type PerfAsk = { set: string; release: string; volunteers: boolean; metric: string; older?: boolean };

type Params = Record<string, string | string[] | undefined>;

function last(params: Params, key: string): string | undefined {
  const v = params[key];
  return Array.isArray(v) ? v[v.length - 1] : v;
}

export function readAsk(params: Params): PerfAsk {
  return {
    set: last(params, "set") ?? "",
    release: last(params, "release") ?? "",
    // As labd reads it: only "false" hides them.
    volunteers: last(params, "volunteers") !== "false",
    older: last(params, "older") === "1",
    metric: last(params, "metric") ?? "",
  };
}

export function askQuery(a: Partial<PerfAsk>): string {
  const q = new URLSearchParams();
  if (a.set) q.set("set", a.set);
  if (a.release) q.set("release", a.release);
  if (a.volunteers === false) q.set("volunteers", "false");
  if (a.older) q.set("older", "1");
  if (a.metric) q.set("metric", a.metric);
  const s = q.toString();
  return s ? `?${s}` : "";
}
