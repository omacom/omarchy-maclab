// @vitest-environment jsdom
import { expect, test } from "vitest";
import { passesAxe, render, text } from "@/test/render";
import { LoadFailed } from "./load-failed";
import { PageLoading } from "./page-loading";

test("a page labd did not give says why, in labd's words", async () => {
  render(<LoadFailed title="My Macs" said="labd is not answering." />);
  expect(text()).toContain("labd is not answering.");
  await passesAxe();
});

test("a page on its way says so", async () => {
  render(<PageLoading title="My account" />);
  expect(document.querySelector("[role=status]")?.textContent).toBe("Asking the lab…");
  await passesAxe();
});
