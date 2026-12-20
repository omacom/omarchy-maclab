import type { Lend, LendConfirm } from "@/components/lend/types";
import { type Loaded, readFixture } from "@/lib/fixtures";

// Lend a Mac and its confirmation page: labd's JSON for lending (ticket 138).
// It comes from web/test/fixtures/lend/ until the web's client (ticket 143)
// calls labd; undefined where neither answers, and the page is then not found.

async function read<T>(fixture: string): Promise<Loaded<T> | undefined> {
  const got = await readFixture<T | { failed: string }>("lend", fixture);
  if (!got) return undefined;
  return typeof got === "object" && got !== null && "failed" in got ? { failed: got.failed } : { data: got as T };
}

export const loadLend = (fixture: string) => read<Lend>(fixture);
export const loadConfirm = (fixture: string) => read<LendConfirm>(fixture);
