// Only these fields cross the client boundary. No enrollment account IDs,
// Lease contacts or private job labels. Only jobs visible to the viewer get a link.
export type City = { id: string; city: string; country: string; lat: number; lon: number; zone: string; state?: boolean };
export type GlobeSpan = { start_ms: number; end_ms: number; state: string; borrower_key?: string; borrower?: string };
export type GlobeMac = {
  hostKey?: string;
  macHandleKey?: string;
  borrowerKey?: string;
  activity?: import("./activity").JobSignal[];
  joined?: number;
  history?: GlobeSpan[];
  leases?: GlobeSpan[];
  name: string;
  chip: string;
  picture: string;
  state: string;
  stateClass: string;
  borrower?: string;
  until?: string;
  expires?: number;
  extended?: boolean;
  online?: boolean;
  macosSeen?: number;
  switching?: string;
  restart?: import("@/lib/labd/contract").Schemas["FleetBootBody"];
  restartFailed?: boolean;
  memoryKiB?: number;
  job?: string;
  canLease?: boolean;
  warning?: string;
  basis?: "profile" | "handle" | "assigned";
  host: string;
  macHandle?: string;
  lab: boolean;
  city?: City;
  avatar?: string;
  edit?: { device_id: string; city: string; avatar: boolean; otherHost?: boolean };
};

export type PersonPin = { key?: string; handle: string; city?: City; avatar?: string };

export type Host = {
  id: string;
  person?: string;
  macHandle?: string;
  name: string;
  lab: boolean;
  city?: City;
  avatar?: string;
  personalAvatar?: string;
  macs: GlobeMac[];
  leases: GlobeMac[];
};

export type Stop = City & { hosts: Host[]; count: number };

export function groupFleet(macs: GlobeMac[], people: PersonPin[] = [], filtered = false) {
  const hosts = new Map<string, Host>();
  const stops = new Map<string, Stop>();
  const personal = new Map<string, Host>();
  // Display handles are not unique over time. Only legacy snapshots lack labels.
  const key = (handle: string, label?: string) => label ? "#" + label : handle.toLowerCase();
  function pin(handle: string, city?: City, avatar?: string, lab = false, fallback = "", label?: string, macHandle?: string) {
    const name = handle || macHandle ? "@" + (handle || macHandle) : lab ? "Lab-owned" : "Volunteer unknown";
    // A public Mac handle is a label, never a host or Lease destination.
    const group = macHandle ? "mac:" + key(macHandle, label) : handle ? key(handle, label) : lab ? "lab" : "?" + fallback;
    const id = [city?.id ?? "", group].join("/");
    let host = hosts.get(id);
    if (!host) {
      host = { id, person: handle ? key(handle, label) : undefined, name, macHandle, lab, city, avatar, macs: [], leases: [] };
      hosts.set(id, host);
    }
    host.avatar ??= avatar;
    return host;
  }
  // Per-enrollment locations always win for physical placement. Personal
  // pins can receive Leases even when their owner has no hardware.
  for (const m of macs) pin(m.host, m.city, m.avatar, m.lab, m.name, m.macHandleKey ?? m.hostKey, m.macHandle).macs.push(m);
  const ordered = [...hosts.values()].sort((a, b) => Number(!!b.city) - Number(!!a.city) || a.id.localeCompare(b.id));
  for (const h of ordered) {
    if (!h.person) continue;
    const handle = h.person;
    if (!personal.has(handle)) personal.set(handle, h);
  }
  for (const p of people) {
    const handle = key(p.handle, p.key);
    const hosted = personal.get(handle);
    // A portrait alone supplies no new destination. Keep the route
    // to an existing host and avoid a second, unplaced entry.
    const profile = !p.city && hosted ? hosted : pin(p.handle, p.city, p.avatar, false, "", p.key);
    profile.avatar ??= p.avatar;
    profile.personalAvatar = p.avatar;
    personal.set(handle, profile);
  }
  for (const m of macs) {
    if (!m.borrower) continue;
    const handle = key(m.borrower, m.borrowerKey);
    // A self-Lease belongs on this enrollment’s outer ring even if the
    // host also has a personal pin or another Mac in a different city.
    const borrower = key(m.host, m.hostKey) === handle
      ? pin(m.host, m.city, m.avatar, m.lab, m.name, m.hostKey)
      : personal.get(handle) ?? pin(m.borrower, undefined, undefined, false, "", m.borrowerKey);
    borrower.leases.push(m);
  }
  const unplaced: Host[] = [];
  for (const h of hosts.values()) {
    if (filtered && !h.macs.length && !h.leases.length) continue;
    if (!h.city) {
      unplaced.push(h);
      continue;
    }
    if (!stops.has(h.city.id)) stops.set(h.city.id, { ...h.city, hosts: [], count: 0 });
    const stop = stops.get(h.city.id)!;
    stop.hosts.push(h);
    stop.count += h.macs.length;
  }
  // Each computer contributes to exactly one physical count.
  const places = [...stops.values()].sort((a, b) => b.lon - a.lon || a.id.localeCompare(b.id));
  const byName = (a: Host, b: Host) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  unplaced.sort(byName);
  const list = places.flatMap((p) => p.hosts.sort(byName)).concat(unplaced);
  // Only prefer a shared, physical host. A lease or personal pin alone
  // must never locate a Mac. Keep the tour in geographic order.
  const featured = list
    .filter((h) => h.city && h.person && h.macs.length && h.name.toLowerCase() === "@maralcbr")
    .sort((a, b) => b.macs.length - a.macs.length)[0];
  if (featured) list.unshift(...list.splice(list.indexOf(featured), 1));
  const initial = featured ?? list.find((h) => h.city && !h.macs.length && h.leases.length) ?? list[0];
  return { places, list, initial, unplaced, missing: unplaced.reduce((n, h) => n + h.macs.length, 0) };
}

export function orbitOf(h: Host) {
  const leased = new Set(h.leases.map((m) => m.name));
  return { inner: h.macs.filter((m) => !leased.has(m.name)), outer: h.leases };
}

export function machinesOf(h: Host) {
  const { inner, outer } = orbitOf(h);
  return [...outer, ...inner];
}

// These keys are labd's BoardPicture values. A device name is chosen by
// its owner and can be unrelated to the hardware.
const models: Record<string, string> = {
  "air-m1": "MacBook Air 13″",
  "air-13": "MacBook Air 13″",
  "air-15": "MacBook Air 15″",
  "pro-13": "MacBook Pro 13″",
  "pro-14": "MacBook Pro 14″",
  "pro-16": "MacBook Pro 16″",
  neo: "MacBook Neo",
  imac: "iMac",
  "mini-cube": "Mac mini",
  "mini-flat": "Mac mini",
  "pro-tower": "Mac Pro",
  studio: "Mac Studio",
};

export function modelOf(mac: Pick<GlobeMac, "picture" | "chip">, short = false) {
  const family = models[mac.picture] ?? "Mac";
  const chip = mac.chip === "Board unknown" ? "" : mac.chip;
  if (!short) return [family, chip].filter(Boolean).join(" · ");
  // "14″ M4 Pro" fits on a crowded ring. Keep "Pro" for base chips,
  // where it distinguishes a MacBook Pro from an Air.
  const prefix = / (Pro|Max)$/.test(chip) ? /^MacBook Pro |^Mac(Book)? / : /^Mac(Book)? /;
  return [family.replace(prefix, ""), chip].filter(Boolean).join(" ");
}

export function placementNote(h: Host): string {
  const label = h.macHandle ? "Mac handle · " : "";
  if (h.macs.some((m) => m.basis === "profile")) return label + "Public profile · Mac location unconfirmed";
  const inferred = h.macs.filter((m) => m.basis === "handle").length;
  if (h.macHandle) {
    if (inferred) return label + "Location inferred from the handle";
    return label + (h.macs.some((m) => m.basis === "assigned") ? "Assigned location" : "Lab-owned");
  }
  if (inferred)
    return inferred === h.macs.length ? "Host inferred from the Mac handle" : `Host inferred from the handle on ${count(inferred)}`;
  if (h.macs.some((m) => m.basis === "assigned")) return "Assigned host location";
  return "";
}

export const fold = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
export const count = (n: number) => n + (n === 1 ? " Mac" : " Macs");
export function matches(h: Host, term: string) {
  return fold([h.name, h.city?.city, h.city?.country, ...machinesOf(h).flatMap((m) => [m.name, modelOf(m)])].join(" ")).includes(
    fold(term),
  );
}

// One flight per directed city pair. A shared path can carry several Macs.
// Local Leases stay on the outer ring. Missing locations never get guessed.
export function leaseRoutes(places: Stop[]) {
  const indices = new Map(places.map((p, i) => [p.id, i]));
  const routes: { from: number; to: number; macs: GlobeMac[] }[] = [];
  for (const [to, place] of places.entries()) {
    const incoming = new Map<number, GlobeMac[]>();
    for (const host of place.hosts) {
      for (const mac of host.leases) {
        const from = mac.city && indices.get(mac.city.id);
        if (from === undefined || from === to) continue;
        const group = incoming.get(from);
        if (group) group.push(mac);
        else incoming.set(from, [mac]);
      }
    }
    for (const [from, macs] of incoming) routes.push({ from, to, macs });
  }
  return routes;
}

export function leaseTime(mac: Pick<GlobeMac, "extended" | "expires" | "until">, time: number) {
  if (mac.extended) return "Until the job ends";
  if (!mac.expires) return mac.until ? "Until " + mac.until : "End time unavailable";
  const seconds = Math.ceil((mac.expires - time) / 1000);
  if (seconds <= 0) return "Checking lease status";
  const pad = (value: number) => String(value).padStart(2, "0");
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(":") + " left";
}
