import terms from "@/test/fixtures/terms/terms.json";

// The terms' data: labd's text (internal/terms), its date and its sha256.
// labd gives them as JSON with ticket 138; until the web calls labd (ticket
// 143) they are read from a fixture, which a test holds to labd's file.
export type Terms = { body: string; date: string; sha256: string };

export type TermsView = { kind: "terms"; terms: Terms } | { kind: "refused"; sentence: string } | { kind: "dark" };

export async function load(): Promise<TermsView> {
  return { kind: "terms", terms };
}
