import { readFixture } from "@/lib/fixtures";

// The terms' data: labd's text (internal/terms), its date and its sha256.
// labd gives them as JSON with ticket 138; until the web calls labd (ticket
// 143) they are read from a fixture (lib/fixtures.ts), which a test holds to
// labd's file.
export type Terms = { body: string; date: string; sha256: string };

export type TermsView = { kind: "terms"; terms: Terms } | { kind: "refused"; sentence: string } | { kind: "dark" };

// The page's data, or undefined for "not found".
export async function load(): Promise<TermsView | undefined> {
  const terms = (await readFixture("terms", "terms")) as Terms | undefined;
  return terms && { kind: "terms", terms };
}
