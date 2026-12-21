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

test("the proxy drops a browser's shell header even on the open sign-in page", async () => {
  const forged = "browser-supplied-shell";
  const response = await proxy(
    new NextRequest("https://lab.omarchy-mac.org/sign-in", { headers: { "X-Lab-Shell": forged } }),
  );
  expect(response.status).toBe(200);
  expect([...response.headers.values()]).not.toContain(forged);
});
