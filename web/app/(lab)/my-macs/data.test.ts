import { afterEach, expect, test, vi } from "vitest";
import { myMacAct, setUpMacOS } from "./actions";
import { load } from "./data";

afterEach(() => vi.unstubAllEnvs());

test("nobody is shown made-up Macs: without fixtures there is no page, and no form does anything", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  expect(await load("volunteer")).toBeUndefined();
  expect(await myMacAct("study-air", { act: "resume" })).toEqual({ refused: expect.stringContaining("nothing has changed") });
  expect(await setUpMacOS("study-air")).toEqual({ refused: expect.stringContaining("nothing has changed") });
});

test("with fixtures, the page has what labd would answer, or its refusal", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  const loaded = await load("volunteer");
  expect(loaded && "data" in loaded && loaded.data.mine.cards?.map((c) => c.name)).toEqual(["study-air", "spare-pro"]);
  expect(await load("error")).toEqual({ failed: "labd is not answering." });
  expect(await load("../../package")).toBeUndefined();
});

test("with fixtures, a form that takes something away asks twice, naming its Mac", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  expect(await myMacAct("study-air", { act: "leave", body: { device_id: "enr-study" } })).toEqual({
    confirm: "Leave: study-air leaves the lab now, any job on it stops, and the lab is removed from it when it next reaches the lab",
  });
  expect(await myMacAct("study-air", { act: "leave", body: { device_id: "enr-study", confirm: true } })).toEqual({ done: true });
  expect(await setUpMacOS("study-air")).toMatchObject({
    line: expect.stringMatching(/^echo \S+ \| sudo \/usr\/local\/lab\/bin\/lab-macos-runner enroll --server \S+ --token-stdin$/),
  });
  expect(await myMacAct("../x", { act: "resume" })).toEqual({ refused: "The lab has no such Mac of yours." });
});
