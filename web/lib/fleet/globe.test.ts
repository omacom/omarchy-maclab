import { afterEach, expect, test, vi } from "vitest";
import type { FleetMac } from "@/app/(lab)/fleet/data";
import { cityOf, findCities } from "./cities";
import { groupFleet, leaseRoutes, leaseTime, matches, placementNote, orbitOf, machinesOf, modelOf, type GlobeMac } from "./globe";
import { globeData } from "./globe-data";
import { query, readView } from "./list";

afterEach(() => vi.unstubAllGlobals());

test.each(["globe", "map"])("Fleet filters and sorting survive a change to %s", (projection) => {
  const view = readView({ view: projection, state: "Needs hands", show: "leased", sort: "-chip" });
  expect(query(view)).toBe(`?view=${projection}&state=needs-hands&show=leased&sort=-chip`);
  expect(query({ ...view, history: true })).toContain("?view=" + projection + "&history=1");
  expect(query({ ...view, projection: undefined })).toBe("?state=needs-hands&show=leased&sort=-chip");
  expect(query(readView({ view: projection, show: "mine" }))).toBe("?show=mine");
});

test("a US state is a broad location, separate from a city or a public profile", () => {
  expect(findCities("Connecticut")[0]).toMatchObject({ state: true, city: "Connecticut", country: "United States" });
  expect(cityOf("4736286")).toMatchObject({ state: true, city: "Texas" });
  expect(findCities("Washington").some((c) => c.state)).toBe(true);
  expect(cityOf("2174003")?.state).toBe(false);
});

test("open the largest placed Marcelo fleet first, never infer a location from a lease", () => {
  const mac: GlobeMac = {
    name: "air", chip: "M3", host: "MaralcBR", lab: true, picture: "air",
    state: "Free", stateClass: "ready", city: cityOf("1850147"), borrower: "guest",
  };
  const guests = [{ handle: "guest", city: cityOf("4736286") }];
  const other = { ...mac, name: "other", city: cityOf("2174003") };
  const { initial, list, places } = groupFleet([other, mac, { ...mac, name: "pro" }], guests);
  expect(initial).toBe(list[0]);
  expect(initial.macs.map((m) => m.name)).toEqual(["air", "pro"]);
  expect(places[0].city).toBe("Brisbane");
  const unplaced = groupFleet([{ ...mac, city: undefined }], guests);
  expect(unplaced.missing).toBe(1);
  expect(unplaced.initial.name).toBe("@guest");
  expect(groupFleet([]).initial).toBeUndefined();
});

test("one pin per city, one entry per host at that city, no inferred locations", () => {
  const tokyo = cityOf("1850147");
  const base: GlobeMac = {
    name: "mini",
    host: "sora",
    lab: false,
    chip: "M4",
    state: "Free",
    stateClass: "ready",
    picture: "mini",
    city: tokyo,
  };
  const result = groupFleet([
    base,
    { ...base, name: "pro" },
    { ...base, name: "air", host: "lin" },
    { ...base, name: "desk", city: cityOf("2174003") },
    { ...base, name: "bench", host: "", lab: true, city: cityOf("missing") },
  ]);
  expect(result.places.map((p) => [p.city, p.hosts.length, p.count])).toEqual([
    ["Brisbane", 1, 1],
    ["Tokyo", 2, 3],
  ]);
  const directory = groupFleet([
    { ...base, basis: "profile" },
    { ...base, name: "pro", host: "lin", basis: "handle" },
  ]);
  expect(placementNote(directory.list[0])).toMatch(/inferred/);
  expect(placementNote(directory.list[1])).toMatch(/unconfirmed/);
  expect(placementNote(result.list[0])).toBe("");
  expect(result.missing).toBe(1);
  expect(result.unplaced[0].name).toBe("Lab-owned");
  expect(result.list.filter((h) => matches(h, "PRO")).map((h) => h.name)).toEqual(["@sora"]);
  expect(findCities("sao paulo")[0].city).toBe("São Paulo");
  expect(cityOf("__proto__")).toBeUndefined();
});

test("only shared portraits are fetched, using the enrolled account rather than the Lease or sign-in", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(new Response(new Uint8Array([1, 2]), { headers: { "Content-Type": "image/jpeg" } }))
    .mockResolvedValueOnce(new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }));
  vi.stubGlobal("fetch", get);
  const row = { name: "desk", volunteer: "lender", holder: "borrower", kind: "Volunteer's", handle: { name: "other" } };
  const data = await globeData([
    { row },
    { row: { ...row, globe: { city: "", avatar_id: 178 } } },
    {
      row: {
        ...row,
        kind: "Lab-owned",
        globe: { city: "1850147", avatar_id: 164, host: "keeper", edit_id: "enrollment", other_host: true },
      },
    },
  ] as unknown as FleetMac[]);
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[0][0]).toBe("https://avatars.githubusercontent.com/u/178?s=96");
  expect(data[0].avatar).toBeUndefined();
  expect(data[1]).toMatchObject({ host: "lender", avatar: "data:image/jpeg;base64,AQI=" });
  expect(data[2].avatar).toBeUndefined();
  expect(data[2]).toMatchObject({ host: "keeper", edit: { avatar: false, otherHost: true } });
  expect(JSON.stringify(data)).not.toMatch(/borrower|avatar_id/);
});

test("model labels use the board picture and chip, including desktops and unidentified Macs", () => {
  expect(modelOf({ picture: "air-13", chip: "M3" })).toBe("MacBook Air 13″ · M3");
  expect(modelOf({ picture: "pro-14", chip: "M4" })).toBe("MacBook Pro 14″ · M4");
  expect(modelOf({ picture: "pro-16", chip: "M2 Max" }, true)).toBe("16″ M2 Max");
  expect(modelOf({ picture: "mini-flat", chip: "M2 Pro" })).toBe("Mac mini · M2 Pro");
  expect(modelOf({ picture: "unknown", chip: "Board unknown" })).toBe("Mac");
});

test("a borrower without hardware keeps a pin, and the borrowed Mac stays at home", () => {
  const pc: GlobeMac = {
    name: "air",
    chip: "M3",
    state: "Leased",
    stateClass: "ready",
    picture: "air-13",
    lab: true,
    host: "owner",
    city: cityOf("4831725"),
    borrower: "guest",
  };
  const people = [
    { handle: "guest", city: cityOf("4736286") },
    { handle: "visitor", city: cityOf("2174003") },
  ];
  const fleet = groupFleet([pc], people);
  const guest = fleet.list.find((h) => h.name === "@guest")!;
  expect(guest.macs).toEqual([]);
  expect(orbitOf(guest)).toEqual({ inner: [], outer: [pc] });
  expect(fleet.places.find((p) => p.city === "Connecticut")?.count).toBe(1);
  expect(fleet.places.find((p) => p.city === "Texas")?.count).toBe(0);
  expect(fleet.places.reduce((sum, p) => sum + p.count, 0)).toBe(1);
  expect(matches(guest, "air")).toBe(true);
  expect(matches(guest, "macbook air")).toBe(true);
  expect(groupFleet([pc], people, true).list.map((h) => h.name)).not.toContain("@visitor");
  const ended = groupFleet([{ ...pc, borrower: undefined }], people);
  expect(ended.list.find((h) => h.name === "@guest")?.leases).toHaveLength(0);
  const self = groupFleet([{ ...pc, borrower: "owner" }]).list[0];
  expect(orbitOf(self).inner).toHaveLength(0);
  expect(orbitOf(self).outer).toHaveLength(1);
  expect(machinesOf(self)).toHaveLength(1);
  expect(self.macs).toHaveLength(1);
  const remotePin = groupFleet([{ ...pc, borrower: "Owner" }], [{ handle: "owner", city: cityOf("4736286") }]);
  expect(remotePin.list.flatMap(machinesOf)).toHaveLength(1);
  expect(orbitOf(remotePin.list.find((h) => h.macs.length)!)).toMatchObject({ inner: [], outer: [{ name: pc.name }] });
  expect(leaseRoutes(remotePin.places)).toEqual([]);
});

test("routes group shared flights and leave local and unknown Leases on their rings", () => {
  const east = cityOf("1850147")!;
  const west = cityOf("4736286")!;
  const base: GlobeMac = {
    name: "pro", host: "sora", city: east, lab: false, chip: "M2", picture: "pro-14",
    state: "Leased", stateClass: "leased", borrower: "kai",
  };
  const other = { ...base, name: "air" };
  const back = { ...base, name: "mini", city: west, host: "kai", borrower: "sora" };
  const portrait = groupFleet([base, back], [{ handle: "kai", avatar: "portrait.jpg" }]);
  expect(portrait.unplaced).toEqual([]);
  expect(portrait.list.find((h) => h.name === "@kai")).toMatchObject({ avatar: "portrait.jpg", leases: [base] });
  expect(leaseRoutes(portrait.places)).toHaveLength(2);
  const { places } = groupFleet([
    base, other, back,
    { ...base, name: "local", borrower: "sora" },
    { ...base, name: "guest", borrower: "guest" },
    { ...base, name: "unknown", city: undefined, host: "elsewhere" },
  ]);
  const flights = leaseRoutes(places);
  expect(flights).toHaveLength(2);
  expect(flights).toContainEqual({ from: 0, to: 1, macs: [base, other] });
  expect(flights).toContainEqual({ from: 1, to: 0, macs: [back] });
});

test("the inspector gets the visible job ID and device readings without job details", async () => {
  const [mac] = await globeData([{
    row: { name: "air", globe: { online: true, memory_kib: 12345, borrower: "kai", expires_ms: 100000 } },
    job: { id: "job42", label: "private job title" },
  } as unknown as FleetMac]);
  expect(mac).toMatchObject({ online: true, memoryKiB: 12345, borrower: "kai", expires: 100000, job: "job42" });
  expect(JSON.stringify(mac)).not.toContain("private job title");
});

test("a countdown rounds up, respects job extensions and never shows negative time", () => {
  expect(leaseTime({ expires: 3600001 }, 0)).toBe("01:00:01 left");
  expect(leaseTime({ expires: 3600001 }, 2001)).toBe("00:59:58 left");
  expect(leaseTime({ expires: 1000 }, 1050)).toBe("Checking lease status");
  expect(leaseTime({ expires: 1000, extended: true }, 1050)).toBe("Until the job ends");
});

test("reused handles keep separate hosts, portraits and borrowers", () => {
  const base: GlobeMac = { name: "a", chip: "M1", picture: "air-m1", state: "Free", stateClass: "ready",
    host: "Ada", hostKey: "first", city: cityOf("1850147"), avatar: "first.jpg", lab: false };
  const second = { ...base, name: "b", host: "ada", hostKey: "second", avatar: "second.jpg" };
  const loan = { ...base, name: "c", borrower: "ada", borrowerKey: "second" };
  const { list } = groupFleet([base, second, loan]);
  expect(list).toHaveLength(2);
  expect(list.find((h) => h.avatar === "second.jpg")?.leases).toEqual([loan]);
  expect(list.find((h) => h.avatar === "first.jpg")?.leases).toEqual([]);
});

test("a Lab-owned Mac's public picture is separate from hosting, routing and editing", async () => {
  const get = vi.fn().mockResolvedValue(new Response(new Uint8Array([3, 4]), { headers: { "Content-Type": "image/png" } }));
  vi.stubGlobal("fetch", get);
  const row = {
    name: "air", kind: "Lab-owned", handle: { handle: "kai" },
    globe: { city: "4831725", handle_avatar_id: 8822, handle_key: "first", edit_id: "record", borrower: "kai" },
  };
  const [mac] = await globeData([{ row }] as unknown as FleetMac[]);
  expect(get).toHaveBeenCalledWith("https://avatars.githubusercontent.com/u/8822?s=96", expect.anything());
  expect(mac).toMatchObject({ host: "", macHandle: "kai", avatar: "data:image/png;base64,AwQ=", edit: { avatar: false } });
  expect(JSON.stringify(mac)).not.toContain("8822");
  const fleet = groupFleet([mac]);
  expect(fleet.unplaced[0].leases).toEqual([mac]);
  const reused = { ...mac, name: "pro", macHandleKey: "second", avatar: "other.jpg" };
  expect(groupFleet([mac, reused]).places[0].hosts).toHaveLength(2);
  expect(fleet.places[0].hosts[0]).toMatchObject({ name: "@kai", macHandle: "kai", leases: [] });
  expect(placementNote(fleet.places[0].hosts[0])).toContain("Mac handle");
  for (const [basis, note] of [["profile", "unconfirmed"], ["assigned", "Assigned"], ["handle", "inferred"]] as const) {
    const group = groupFleet([{ ...mac, basis }]).list.find((h) => h.macHandle)!;
    expect(placementNote(group)).toContain("Mac handle");
    expect(placementNote(group)).toContain(note);
  }
  expect(leaseRoutes(fleet.places)).toEqual([]);
});
