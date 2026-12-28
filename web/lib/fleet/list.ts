// Fleet's filters and sort, kept in the address: ?view=globe or map, ?state= (a state's words,
// as a slug), ?show=leased (the Macs the viewer leases), ?sort= (a column,
// "-" first for the other way) and ?mac= (the Mac whose job the side panel
// shows). The table groups the Macs by their chip's generation whatever the
// sort; without one they keep labd's order: by Chip, then by state.

import { stateClass, stateLook } from "./state";

export const sortKeys = { name: "Machine", state: "State", chip: "Chip", kernel: "Kernel", holder: "Lease holder" } as const;
export type SortKey = keyof typeof sortKeys;

export type View = { history?: boolean; projection?: "globe" | "map"; state: string; show: "" | "leased" | "mine"; sort: "" | SortKey; desc: boolean; mac: string };

type Params = Record<string, string | string[] | undefined>;

const one = (params: Params, key: string) => {
  const v = params[key];
  return (Array.isArray(v) ? v[v.length - 1] : v) ?? "";
};

export const slug = (words: string) =>
  words
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// A row as the list needs it.
export type Listed = {
  name: string;
  state: string;
  stateClass?: string;
  chip: string;
  kernel: string;
  holder: string;
  mine: boolean;
  lent?: boolean;
};

export function readView(params: Params): View {
  const projection = one(params, "view");
  const sort = one(params, "sort");
  const key = sort.replace(/^-/, "");
  return {
    ...((projection === "globe" || projection === "map") && one(params, "show") !== "mine" ? { projection, ...(one(params, "history") === "1" ? { history: true } : {}) } : {}),
    state: slug(one(params, "state")),
    show: one(params, "show") === "leased" ? "leased" : one(params, "show") === "mine" ? "mine" : "",
    sort: key in sortKeys ? (key as SortKey) : "",
    desc: key in sortKeys && sort.startsWith("-"),
    mac: /^[a-z0-9][a-z0-9-]{0,40}$/.test(one(params, "mac")) ? one(params, "mac") : "",
  };
}

// query is the address of a view, leaving out what is the default.
export function query(v: View): string {
  const q = new URLSearchParams();
  if (v.projection) q.set("view", v.projection);
  if (v.projection && v.history) q.set("history", "1");
  if (v.state) q.set("state", v.state);
  if (v.show) q.set("show", v.show);
  if (v.sort) q.set("sort", `${v.desc ? "-" : ""}${v.sort}`);
  if (v.mac) q.set("mac", v.mac);
  const s = q.toString();
  return s ? `?${s}` : "";
}

// labd's order of states, a Mac waiting for a person first (page_macs.go).
const stateOrder = ["hands", "recovering", "running", "baseline", "ready", "paused", "macos", "switching", "offline", "left"];
function rank(m: Listed): number {
  const at = stateOrder.indexOf(stateClass(m.state, m.stateClass));
  return at < 0 ? stateOrder.length : at;
}

// The states the Macs are in, as the filter offers them: slug and words.
export function stateChoices(macs: Listed[]): [string, string][] {
  const seen = new Map<string, string>();
  for (const m of macs) {
    const words = stateLook(m.state, m.stateClass).words;
    seen.set(slug(words), words);
  }
  return [...seen.entries()];
}

export function narrow<T>(macs: T[], listed: (t: T) => Listed, v: View): T[] {
  const out = macs.filter((t) => {
    const m = listed(t);
    return (!v.state || slug(stateLook(m.state, m.stateClass).words) === v.state) && (!v.show || (v.show === "mine" ? m.lent : m.mine));
  });
  if (!v.sort) return out;
  const key = (m: Listed): string | number =>
    v.sort === "state" ? rank(m) : v.sort === "holder" ? m.holder || "\uffff" : v.sort === "name" ? m.name : m[v.sort as "chip" | "kernel"];
  const sorted = out.toSorted((a, b) => {
    const x = key(listed(a));
    const y = key(listed(b));
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return c || listed(a).name.localeCompare(listed(b).name);
  });
  return v.desc ? sorted.toReversed() : sorted;
}
