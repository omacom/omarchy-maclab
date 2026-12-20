import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET } from "./route";

beforeEach(() => vi.stubEnv("LAB_WEB_FIXTURES", "1"));
afterEach(() => vi.unstubAllEnvs());

const asked = (name: string) =>
  GET(new Request(`http://lab.test/next/my-macs/${name}`), { params: Promise.resolve({ name }) } as RouteContext<"/my-macs/[name]">);

test("a Notice's link leads to the Mac's place on My Macs", async () => {
  const answer = await asked("study-air");
  expect(answer.status).toBe(303);
  expect(answer.headers.get("location")).toBe("http://lab.test/next/my-macs#mac-study-air");
});

test("a link with no Mac's name in it is not found", async () => {
  expect((await asked("Not%20a%20name")).status).toBe(404);
});

test("without fixtures there is no My Macs to lead to", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  expect((await asked("study-air")).status).toBe(404);
});
