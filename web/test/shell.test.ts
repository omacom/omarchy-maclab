import { NextRequest } from "next/server";
import { expect, test } from "vitest";

import { proxy } from "@/proxy";


test("the proxy drops a browser's shell header even on the open sign-in page", async () => {
  const forged = "browser-supplied-shell";
  const response = await proxy(
    new NextRequest("https://lab.omarchy-mac.org/sign-in", { headers: { "X-Lab-Shell": forged } }),
  );
  expect(response.status).toBe(200);
  expect([...response.headers.values()]).not.toContain(forged);
});
