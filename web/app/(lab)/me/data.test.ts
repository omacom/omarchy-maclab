import { afterEach, expect, test, vi } from "vitest";
import { makeToken, revokeToken } from "./actions";
import { load } from "./data";

afterEach(() => vi.unstubAllEnvs());

test("without fixtures there is no page, and no token is made", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  expect(await load("volunteer")).toBeUndefined();
  expect(await makeToken("desk", "90")).toEqual({ refused: expect.stringContaining("nothing has changed") });
});

test("with fixtures, the account labd would answer has no token's value in it", async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
  const loaded = await load("volunteer");
  expect(loaded && "data" in loaded && loaded.data.account.handle).toBe("grace");
  expect(JSON.stringify(loaded)).not.toContain("lab_example");
  expect(await makeToken("desk", "90")).toMatchObject({ name: "desk", secret: "lab_example_not_a_real_token_value" });
  expect(await makeToken('a "quoted" name', "90")).toEqual({ refused: expect.stringContaining("double quote") });
  expect(await makeToken("desk", "7")).toEqual({ refused: expect.stringContaining("30 days") });
  expect(await revokeToken(11, false)).toMatchObject({ confirm: expect.stringContaining("whatever uses it stops now") });
});
