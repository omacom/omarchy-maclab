import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

test("an address under the preview build's path", async () => {
  vi.stubEnv("LAB_WEB_BASE_PATH", "/next");
  const { withBase } = await import("./base-path");
  expect(withBase("/relay/api/jobs/1045/files/journal.txt")).toBe("/next/relay/api/jobs/1045/files/journal.txt");
});

test("an address at the root build's", async () => {
  vi.stubEnv("LAB_WEB_BASE_PATH", "");
  const { withBase } = await import("./base-path");
  expect(withBase("/jobs")).toBe("/jobs");
});
