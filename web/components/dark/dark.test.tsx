import { expect, test, vi } from "vitest";
import { DarkNotice } from "@/components/dark/dark-notice";
import { axeViolations, render } from "@/test/static-render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

// What a visitor sees while the lab is Dark: labd does not answer the web.

test("the Dark page says the lab cannot be reached, what still works, and that it tries again", async () => {
  const { document, text, window } = render(<DarkNotice />);
  expect(document.querySelector("h2")?.textContent).toBe("Omarchy Mac Lab cannot be reached right now");
  expect(text).toContain("A test runs in full on any Mac without the lab: only its upload waits.");
  expect(document.querySelector("code")?.textContent).toBe("lab test --upload <path>");
  expect(text).toContain("No Mac can be Hard reset until the lab is back.");
  expect(text).toContain("This page tries again every minute.");
  expect(text).not.toMatch(/\b(down|outage|offline)\b/i);
  expect(await axeViolations(window)).toEqual([]);
});
