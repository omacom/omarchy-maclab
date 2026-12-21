import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { proxy } from "@/proxy";

const origin = "https://lab.omarchy-mac.org";
test.each([
  ["/r/r1", "/results/reports/r1"],
  ["/reports/r1", "/results/reports/r1"],
  ["/matrix", "/results"],
  ["/macs", "/fleet"],
  ["/benchmarks", "/performance"],
  ...["features", "features/gpu", "models", "models/j416c", "gaps", "aurora", "data", "reports", "compares", "compares/c"].map(
    path => ["/" + path, "/results/" + path],
  ),
])("the old %s link carries its filters to %s", async (from, to) => {
  const query = "?show=leased&sort=-name";
  const response = await proxy(new NextRequest(origin + from + query));
  expect(response.status).toBe(307);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("location")).toBe(origin + to + query);
});

test("an old sign-in returns to sign-in without carrying the old code", async () => {
  const response = await proxy(new NextRequest(origin + "/auth/github/callback?state=old"));
  expect(response.status).toBe(307);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("location")).toBe(origin + "/sign-in");
});

test("the old page links leave deletion, forms and Docs alone", async () => {
  for (const request of [
    new NextRequest(origin + "/reports/r/deletion"),
    new NextRequest(origin + "/reports", { method: "POST", headers: { origin } }),
    new NextRequest(origin + "/models", { headers: { host: "docs.omarchy-mac.org" } }),
  ]) expect((await proxy(request)).headers.has("location")).toBe(false);
});
