import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/base-path", () => ({ basePath: "/next", withBase: (path: string) => "/next" + path }));
import { proxy } from "@/proxy";

test("the preview refuses a page added tomorrow, including actions and prefetches", async () => {
  for (const method of ["GET", "POST"]) {
    const answer = await proxy(
      new NextRequest("https://lab.omarchy-mac.org/tomorrow", {
        method,
        headers: { origin: "https://lab.omarchy-mac.org", RSC: "1", "Next-Router-Prefetch": "1" },
      }),
    );
    expect(answer.status).toBe(403);
  }
});
