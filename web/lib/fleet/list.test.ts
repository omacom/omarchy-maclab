import { describe, expect, test } from "vitest";
import { type Listed, narrow, query, readView, stateChoices } from "./list";
import { stateLook } from "./state";

const mac = (name: string, state: string, holder = "", mine = false): Listed => ({ name, state, chip: name.slice(0, 2), kernel: "", holder, mine });
const macs = [mac("b", "Free"), mac("a", "Needs hands"), mac("c", "Leased", "ada", true), mac("d", "Not seen")];
const id = (m: Listed) => m;

describe("the address", () => {
  test("reads a view and writes it back, leaving out the defaults", () => {
    const v = readView({ state: "Needs hands", show: "leased", sort: "-holder", mac: "m2-max" });
    expect(v).toEqual({ state: "needs-hands", show: "leased", sort: "holder", desc: true, mac: "m2-max" });
    expect(query(v)).toBe("?state=needs-hands&show=leased&sort=-holder&mac=m2-max");
    expect(query(readView({}))).toBe("");
  });
  test("drops what it does not know", () => {
    expect(readView({ sort: "serial", show: "all", mac: "../x" })).toEqual({ state: "", show: "", sort: "", desc: false, mac: "" });
  });
});

describe("narrow", () => {
  test("keeps labd's order without a sort", () => {
    expect(narrow(macs, id, readView({})).map((m) => m.name)).toEqual(["b", "a", "c", "d"]);
  });
  test("filters by the state's design words and by one's own Leases", () => {
    expect(narrow(macs, id, readView({ state: "idle" })).map((m) => m.name)).toEqual(["b"]);
    expect(narrow(macs, id, readView({ show: "leased" })).map((m) => m.name)).toEqual(["c"]);
  });
  test("Mine is the Macs I lend, not those I lease", () => {
    const fleet = macs.map((row) => ({ ...row, lent: row.name === "d" }));
    const view = readView({ show: "mine" });
    expect(query(view)).toBe("?show=mine");
    expect(narrow(fleet, id, view).map((m) => m.name)).toEqual(["d"]);
  });
  test("sorts by state in labd's order, a Mac waiting for a person first", () => {
    expect(narrow(macs, id, readView({ sort: "state" })).map((m) => m.name)).toEqual(["a", "b", "c", "d"]);
    expect(narrow(macs, id, readView({ sort: "-state" })).map((m) => m.name)).toEqual(["d", "c", "b", "a"]);
  });
  test("puts a Mac nobody leases last by holder", () => {
    expect(narrow(macs, id, readView({ sort: "holder" })).map((m) => m.name)[0]).toBe("c");
  });
  test("offers the states the Macs are in, in the design's words", () => {
    expect(stateChoices(macs)).toEqual([["idle", "Idle"], ["needs-hands", "Needs hands"], ["leased", "Leased"], ["offline", "Offline"]]);
  });
});

describe("stateLook", () => {
  test("tells the colour from labd's class, else from its words", () => {
    expect(stateLook("Running a job", "running").dot).toBe("bg-status-leased");
    expect(stateLook("Free").dot).toBe("bg-status-idle");
    expect(stateLook("Left the lab")).toEqual({ words: "Left", dot: "", quiet: true });
    expect(stateLook("Something new").dot).toBe("border border-ink-quiet");
  });
});
