import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { load, type TermsView } from "@/app/(lab)/terms/data";
import { TermsShown } from "@/components/terms/terms";
import { axeViolations, render } from "@/test/static-render";


vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

beforeEach(() => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
});
// The terms, for anyone: labd's text, byte for byte, with its date
// (internal/terms).

const terms = join(import.meta.dirname, "..", "..", "..", "internal", "terms");
const shipped = readFileSync(join(terms, "terms.txt"), "utf8");
const dated = /^const date = "(\d{4}-\d{2}-\d{2})"$/m.exec(readFileSync(join(terms, "terms.go"), "utf8"))?.[1];

const page = (view: TermsView) => render(<TermsShown view={view} />);

describe("the terms", () => {
  test("are labd's text, byte for byte, with its date and sha256", async () => {
    const view = await load();
    if (view?.kind !== "terms") throw new Error(`the terms' data: ${JSON.stringify(view)}`);
    expect(view.terms.body).toBe(shipped);
    expect(view.terms.date).toBe(dated);
    expect(view.terms.sha256).toBe(createHash("sha256").update(shipped).digest("hex"));

    const { document } = page(view);
    expect(document.querySelector("h1")?.textContent).toBe("Terms");
    expect(document.querySelector("[data-terms]")?.textContent).toBe(shipped);
    const time = document.querySelector("time");
    expect(time?.getAttribute("datetime")).toBe(dated);
    expect(time?.textContent).toBe(dated);
    expect(document.querySelector("[data-sha256]")?.textContent).toBe(view.terms.sha256);
  });

  test("show labd's sentence when it refuses, and the Dark page when it cannot be reached", () => {
    expect(page({ kind: "refused", sentence: "No." }).document.querySelector("[role=alert]")?.textContent).toContain("No.");
    expect(page({ kind: "dark" }).text).toContain("Omarchy Mac Lab cannot be reached right now");
  });

  test("pass axe", async () => {
    for (const view of [(await load())!, { kind: "dark" }] as TermsView[]) {
      expect(await axeViolations(page(view).window), view.kind).toEqual([]);
    }
  });
});
