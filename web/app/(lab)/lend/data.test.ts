import { afterEach, expect, test, vi } from "vitest";
import { approve, checkCode } from "./actions";
import { loadConfirm, loadLend } from "./data";

afterEach(() => vi.unstubAllEnvs());

test("without fixtures there is no page, and no Mac is lent", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  expect(await loadLend("leave")).toBeUndefined();
  expect(await loadConfirm("confirm")).toBeUndefined();
  expect(await checkCode("ABCD-2345")).toEqual({ refused: expect.stringContaining("nothing has changed") });
});

test("with fixtures, a Mac is lent only with the terms' SHA-256", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  const lend = await loadLend("leave");
  expect(lend && "data" in lend && lend.data.install_url).toBe("https://lab.example.test/install/lab");
  expect(await checkCode("abcd-2345")).toMatchObject({ lend: { code: "ABCD-2345" } });
  expect(await approve({ code: "ABCD-2345", name: "study-air", accept_terms: "" })).toEqual({ refused: "Accept the terms to lend this Mac." });
  expect(
    await approve({ code: "ABCD-2345", name: "study-air", accept_terms: "95acc62011fc090b81380fb1fc68c514b888ac3558e97b37d652f5b1481c71b7" }),
  ).toMatchObject({ my_macs: true });
});
