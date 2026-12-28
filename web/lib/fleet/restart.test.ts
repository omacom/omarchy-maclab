import { expect, test, vi } from "vitest";
import { restartMac } from "@/app/(lab)/fleet/place";
import { post } from "@/lib/people/labd";

vi.mock("@/lib/people/labd", () => ({ connected: () => true, post: vi.fn(async () => ({})) }));

test.each(["omarchy", "macos"])("Fleet forwards labd's 16-byte ticket to restart into %s", async (target) => {
  const ticket = "ab19".repeat(8);
  vi.mocked(post).mockClear();
  for (const bad of [ticket.slice(0, 16), ticket + "a", "g".repeat(32)]) {
    expect((await restartMac("m2-max", { target, ticket: bad })).done).toBe(false);
  }
  expect(post).not.toHaveBeenCalled();
  expect((await restartMac("m2-max", { target, ticket })).done).toBe(true);
  expect(post).toHaveBeenCalledWith("/fleet", "POST /api/macs/{name}/boot", {
    params: { name: "m2-max" }, body: { target, ticket },
  });
});
