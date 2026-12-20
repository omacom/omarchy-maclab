import { afterEach, expect, test, vi } from "vitest";
import { fixture, played, playReportAct, playedActs } from "./played";

afterEach(() => {
  vi.unstubAllEnvs();
  playedActs.deleted.clear();
  playedActs.hidden.clear();
});

test("nothing is played unless the web is told to read fixtures", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  expect(await played({ as: "maintainer" })).toBeUndefined();
  vi.stubEnv("LAB_WEB_FIXTURES", "true");
  expect(await played({ as: "maintainer" })).toBeUndefined();
});

test("a viewer the address does not name is signed out", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  expect(await played({})).toEqual({ viewer: "signed-out", state: "" });
  expect(await played({ as: "admin" })).toEqual({ viewer: "signed-out", state: "" });
  expect(await played({ as: ["maintainer", "m-team"], fixture: "empty" })).toEqual({ viewer: "maintainer", state: "empty" });
});

test("a fixture's name cannot reach outside the fixtures", async () => {
  expect(await fixture("report", "q4Xh2LmA9pRt")).toBeDefined();
  for (const name of ["../../package", "..", ".hidden", "a/b", "nothing-here"]) expect(await fixture("report", name), name).toBeUndefined();
  expect(await fixture("../report", "q4Xh2LmA9pRt")).toBeUndefined();
});

test("delete asks first with labd's sentence, then deletes for good", () => {
  expect(playReportAct("r1", "delete", false)).toEqual({ asked: "Delete this report and its evidence for good" });
  expect(playedActs.deleted.has("r1")).toBe(false);
  expect(playReportAct("r1", "delete", true)).toEqual({ done: true });
  expect(playReportAct("r1", "hide", false)).toEqual({ refused: "No report has that id." });
  expect(playReportAct("r2", "hide", false)).toEqual({ done: true });
  expect(playedActs.hidden.get("r2")).toBe(true);
});
