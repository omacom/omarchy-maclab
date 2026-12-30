import { expect, test } from "vitest";
import { navigation, commands } from "@/lib/shell/navigation";

test("each section lands on the first page labd offers and search uses the same pages", () => {
  const sections = navigation([
    { name: "Fleet", pages: ["/my-macs"] },
    { name: "Models", pages: ["/models"] },
    { name: "Results", pages: ["/matrix"] },
    { name: "Builds & Releases", pages: ["/candidates"] },
    { name: "People & Access", pages: ["/lend"] },
  ]);
  expect(sections.map((s) => s.href)).toEqual(["/my-macs", "/models", "/results", "/candidates", "/lend"]);
  expect(commands(sections).map((c) => c.href)).toEqual([
    "/my-macs",
    "/models",
    "/results",
    "/candidates",
    "/lend",
  ]);
});

test("a published Compare has its own reach, separate from the Maintainers' list", async () => {
  const { pageOf } = await import("@/lib/shell/navigation");
  expect(pageOf("/results/compares")).toBe("/compares");
  expect(pageOf("/results/compares/example")).toBeUndefined();
});
