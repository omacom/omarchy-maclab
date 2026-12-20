import type { AccountData } from "@/components/me/types";
import { type Loaded, readFixture } from "@/lib/fixtures";

// My account's data: the person's own account from labd (ticket 137) and
// their browser sessions from the web's own store (ticket 144). It comes from
// web/test/fixtures/me/ until both are there; undefined where neither
// answers, and the page is then not found.
export async function load(fixture: string): Promise<Loaded<AccountData> | undefined> {
  const read = await readFixture<AccountData | { failed: string }>("me", fixture);
  if (!read) return undefined;
  return "failed" in read ? { failed: read.failed } : { data: read };
}
