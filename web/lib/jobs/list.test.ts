import { describe, expect, test } from "vitest";
import jobs from "@/test/fixtures/jobs/jobs.json";
import { choices, narrow, query, readFilters } from "./list";
import type { Job } from "./types";

const all = jobs as Job[];
const ids = (js: Job[]) => js.map((j) => j.id);

describe("the Jobs list's address", () => {
  test("reads its filters, and leaves out what it does not know", () => {
    expect(readFilters({ mac: "m2-max", state: "running", kind: "boot", by: "@ada", sort: "mac" })).toEqual({
      mac: "m2-max",
      state: "running",
      kind: "boot",
      by: "ada",
      sort: "mac",
    });
    expect(readFilters({ state: "exploded", kind: "nope", sort: "size" })).toEqual({ mac: "", state: "", kind: "", by: "", sort: "asked" });
  });

  test("writes only what is filtered, and reads back the same", () => {
    const f = readFilters({ mac: "m1-pro", by: "lab", sort: "-asked" });
    expect(query(f)).toBe("?mac=m1-pro&by=lab&sort=-asked");
    expect(readFilters(Object.fromEntries(new URLSearchParams(query(f))))).toEqual(f);
    expect(query(readFilters({}))).toBe("");
  });
});

describe("the Jobs list", () => {
  test("is newest first", () => {
    expect(ids(narrow(all, readFilters({})))).toEqual(["1046", "1047", "1045", "1044", "1043", "1042", "1041", "1040", "1039"]);
  });

  test("filters by Mac, state, kind and person", () => {
    expect(ids(narrow(all, readFilters({ mac: "m2-max" })))).toEqual(["1047", "1045", "1040"]);
    expect(ids(narrow(all, readFilters({ state: "running" })))).toEqual(["1046", "1047"]);
    expect(ids(narrow(all, readFilters({ state: "queued" })))).toEqual(["1046"]);
    expect(ids(narrow(all, readFilters({ kind: "compare" })))).toEqual(["1040"]);
    expect(ids(narrow(all, readFilters({ by: "grace" })))).toEqual(["1046", "1043", "1042"]);
    expect(ids(narrow(all, readFilters({ by: "lab" })))).toEqual(["1041", "1039"]);
    expect(ids(narrow(all, readFilters({ mac: "m1-pro", by: "grace", state: "done" })))).toEqual(["1042"]);
  });

  test("sorts oldest first, or by Mac", () => {
    expect(ids(narrow(all, readFilters({ sort: "-asked" })))[0]).toBe("1039");
    expect(ids(narrow(all, readFilters({ sort: "mac" })))).toEqual(["1046", "1042", "1039", "1043", "1041", "1047", "1045", "1040", "1044"]);
  });

  test("offers the Macs and people its jobs name", () => {
    expect(choices(all)).toEqual({ macs: ["m1-pro", "m2-air", "m2-max", "m3-pro"], people: ["ada", "grace", "ravi"] });
  });
});
