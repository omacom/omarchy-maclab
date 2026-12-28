import type { Schemas } from "@/lib/labd/contract";
import { connected, read } from "@/lib/people/labd";
import { unreachable } from "@/lib/labd/client";
import { readFixture } from "@/lib/fixtures";

export type Terms = Pick<Schemas["TermsShown"], "body" | "date" | "sha256">;

export type TermsView = { kind: "terms"; terms: Terms } | { kind: "refused"; sentence: string } | { kind: "dark" };

// The page's data, or undefined for "not found".
export async function load(): Promise<TermsView | undefined> {
  if (connected()) {
    const result = await read("/terms", "GET /api/terms", {});
    if ("data" in result) return { kind: "terms", terms: result.data };
    return result.failed === unreachable ? { kind: "dark" } : { kind: "refused", sentence: result.failed };
  }
  const terms = (await readFixture("terms", "terms")) as Terms | undefined;
  return terms && { kind: "terms", terms };
}
