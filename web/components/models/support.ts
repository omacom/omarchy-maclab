import { chipIn, generationOf } from "@/lib/chips";
import type { Schemas } from "@/lib/labd/contract";

export type Board = Schemas["ModelSupport"];
export type Release = Schemas["ChannelKernel"];
export type Point = Schemas["ModelPoint"];
export type Evidence = Schemas["ModelEvidence"];
export type File = Schemas["BoardFile"];

export const channels = { all: "All kernels", stable: "Stable", rc: "RC", edge: "Edge" };
export type Channel = keyof typeof channels;

export const hardware = [
  ["gpu", "GPU", "Graphics"],
  ["dcp", "Display", "Display controller"],
  ["wifi", "Wi-Fi", "Wi-Fi"],
  ["speakers", "Audio", "Speakers"],
  ["bluetooth", "BT", "Bluetooth"],
  ["microphones", "Mic", "Microphones"],
  ["usb4-displays", "USB-C display", "USB-C displays"],
  ["touch-id", "Touch ID", "Touch ID"],
] as const;
export const sleep = [
  ["s2idle", "Light sleep", "Light sleep (s2idle)"],
  ["deep", "Deep sleep", "Deep sleep"],
  ["sleep.lid-suspend", "Lid + wake", "Lid sleep and wake"],
  ["sleep.wifi-after-resume", "Wi-Fi wake", "Wi-Fi after wake"],
  ["sleep.thunderbolt-after-resume", "TB wake", "Thunderbolt after wake"],
  ["power.sleep-drain", "Sleep drain", "Battery drain during sleep"],
  ["sleep.clamshell", "Clamshell", "Clamshell with external display"],
] as const;
export const declarations = [
  ["GPU", "GPU", "GPU"],
  ["Display", "Display", "Display controller"],
  ["WiFi", "Wi-Fi", "Wi-Fi"],
  ["Sleep", "Sleep controller", "Sleep controller"],
] as const;
export const metrics = {
  reports: "With reports", verified: "With Verified runs", gpu: "GPU works", dcp: "Display works",
  wifi: "Wi-Fi works", speakers: "Speakers work", s2idle: "Light sleep logged", deep: "Deep sleep logged",
};
export type Metric = keyof typeof metrics;

export type Selection = {
  kernel: boolean;
  channel: Channel;
  extended: boolean;
  gaps: boolean;
  desktops: boolean;
  date: string;
  metric: Metric;
  board: string;
  config: string;
};

function validDay(day: string) {
  return /^\d{4}-\d\d-\d\d$/.test(day) && day >= "0001-01-01" &&
    Number.isFinite(Date.parse(day)) && isoDay(epochDay(day)) === day;
}

export function selection(input: Record<string, string>): Selection {
  return {
    kernel: input.view !== "testing",
    channel: Object.hasOwn(channels, input.channel) ? input.channel as Channel : "all",
    extended: input.extended === "1", gaps: input.gaps === "1", desktops: input.desktops === "1",
    date: validDay(input.date) ? input.date : "",
    metric: Object.hasOwn(metrics, input.metric) ? input.metric as Metric : "reports", board: input.board || "", config: input.config || "",
  };
}

// Leave unrelated query parameters alone when sharing a review.
export function address(url: URL, state: Selection) {
  const values = {
    view: !state.kernel && "testing", channel: state.channel !== "all" && state.channel,
    date: state.date, metric: state.metric !== "reports" && state.metric, extended: state.extended && "1",
    gaps: state.gaps && "1", board: state.board, config: state.config, desktops: state.desktops && "1",
  };
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  return url.pathname + url.search;
}

export function modelName(model: Board) {
  const name = model.Name;
  const chip = chipIn(name);
  const family = generationOf(chip) || "Other";
  const book = name.includes("MacBook");
  const size = /(\d+)-inch/.exec(name)?.[1] ?? "13";
  const kind = name.split(" (")[0].replace(/^MacBook /, "");
  const ports = /[24]-port/.exec(name)?.[0];
  const display = /OLED/i.test(name) || /^k11[46]/.test(model.Board) ? " PROLED" : "";
  const cores = /^j51[46][mc]$/.test(model.Board) ? (model.Board.endsWith("c") ? "16-core" : "14-core") : "";
  const label = book ? `${kind} ${size}″${display}` : [kind, ports].filter(Boolean).join(" ");
  const rank = [family, family + " Pro", family + " Max", family + " Ultra"].indexOf(chip);
  return { book, chip, family, label, cores, sort: [kind, Number(!!display), rank, size, cores, model.Board].join("/") };
}

export function historyFor(board: Pick<Board, "History" | "Packages">, channel: Channel, release?: Release) {
  if (channel === "all") return board.History ?? [];
  return board.Packages?.find(p => p.Kernel === release?.Kernel && p.Version === release?.Version)?.History ?? [];
}

export function rowsFor(models: Board[], channel: Channel, release?: Release) {
  return models.map(model => ({
    model, release, ...modelName(model),
    history: historyFor(model, channel, release),
    tree: release?.Trees?.find(t => t.Board === model.Board && t.SoC === model.SoC),
    runs: new Map(model.Runs?.map(r => [r.ID, r])),
  })).sort((a, b) => a.sort.localeCompare(b.sort));
}
export type Row = ReturnType<typeof rowsFor>[number] & { config?: Schemas["ModelConfiguration"] };
export function configKey(row: Row) {
  const c = row.config;
  return !c ? "" : c.Bin === "unknown" ? "unknown" : `${c.CPUCores}-${c.GPUCores}`;
}

// Use the independently scored histories. Never copy a board-level result
// to untested configurations. Only show unmatched runs in their own scope.
export function testingRows(rows: Row[], channel: Channel, day: string, release?: Release): Row[] {
  return rows.flatMap(row => {
    if (!row.model.Configurations?.length) return [row];
    return row.model.Configurations.flatMap(config => {
      const history = config.BoardHistory ? row.history : historyFor(config, channel, release);
      if (config.Bin === "unknown" && !history.some(point => point.Day <= day)) return [];
      return [{ ...row, config, history }];
    });
  });
}

export const matched = (row: Row) => row.config?.Bin !== "unknown";
export const at = (row: Row, day: string) => row.history.findLast(point => point.Day <= day);
export const evidence = (point: Point | undefined, id: string) => point?.Evidence?.find(e => e.Feature === id);

export function counts(point: Point | undefined, metric: Metric) {
  if (metric === "reports") return !!point;
  if (metric === "verified") return !!point?.Verified;
  return evidence(point, metric)?.State === (metric === "deep" || metric === "s2idle" ? "logged" : "works");
}

export const epochDay = (iso: string) => Date.parse(iso) / 86400000;
export const isoDay = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10);
export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// Count each MacBook once. A later failure or uncertainty can lower the line.
// Between uploads the previous observation is the last published evidence.
export function progress(rows: Row[], metric: Metric, today: string, start = "") {
  // A shared historical link can predate every remaining report after a withdrawal.
  let from = start && start < today ? start : today;
  const changes = new Map<string, number>([[today, 0]]);
  for (const row of rows) {
    const first = row.model.History?.[0]?.Day;
    if (first && first < from) from = first;
    let before = 0;
    for (const point of row.history) {
      if (point.Day > today) continue;
      const value = Number(row.book && counts(point, metric));
      changes.set(point.Day, (changes.get(point.Day) ?? 0) + value - before);
      before = value;
    }
  }
  if (!changes.has(from)) changes.set(from, 0);
  let total = 0;
  return [...changes.keys()].sort().map(day => ({ day, count: total += changes.get(day)! }));
}
