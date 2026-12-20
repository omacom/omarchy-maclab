import { expect, test } from "vitest";
import { exportHref, webHref } from "./href";

test("labd's Results pages are under /results in the web", () => {
  expect(webHref("/matrix")).toBe("/results");
  expect(webHref("/matrix?group=build&model=j314s")).toBe("/results?group=build&model=j314s");
  expect(webHref("/models")).toBe("/results/models");
  expect(webHref("/models/j314s#feature-gpu")).toBe("/results/models/j314s#feature-gpu");
  expect(webHref("/features/gpu?stack=converged")).toBe("/results/features/gpu?stack=converged");
  expect(webHref("/reports/r7Kq2mXa")).toBe("/results/reports/r7Kq2mXa");
  expect(webHref("/reports?build=b1")).toBe("/results/reports?build=b1");
  expect(webHref("/compares/j-91")).toBe("/results/compares/j-91");
  expect(webHref("/gaps")).toBe("/results/gaps");
  expect(webHref("/aurora")).toBe("/results/aurora");
  expect(webHref("/data")).toBe("/results/data");
});

test("every other page stays where it was", () => {
  expect(webHref("/jobs/j-91")).toBe("/jobs/j-91");
  expect(webHref("/macs/m1-pro")).toBe("/macs/m1-pro");
  expect(webHref("/candidates/set-1")).toBe("/candidates/set-1");
  expect(webHref("/performance/j314s/8")).toBe("/performance/j314s/8");
  expect(webHref("/modelsx")).toBe("/modelsx");
  expect(webHref("/datasets")).toBe("/datasets");
});

test("an address that is not a path of the lab is left alone", () => {
  expect(webHref("https://github.com/omacom/linux")).toBe("https://github.com/omacom/linux");
  expect(webHref("//elsewhere.example/models")).toBe("//elsewhere.example/models");
});

test("an export is labd's own address, and nothing else is one", () => {
  expect(exportHref("/api/v1/matrix.json?group=model")).toBe("/api/v1/matrix.json?group=model");
  expect(exportHref("/api/v1/checks.csv")).toBe("/api/v1/checks.csv");
  expect(exportHref("/matrix")).toBeUndefined();
  expect(exportHref("https://elsewhere.example/api/v1/matrix.json")).toBeUndefined();
});
