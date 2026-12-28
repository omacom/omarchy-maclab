import { connected, read as page } from "@/lib/people/labd";
import type { Lend, LendConfirm } from "@/components/lend/types";
import { type Loaded, readFixture } from "@/lib/fixtures";

async function read<T>(fixture: string): Promise<Loaded<T> | undefined> {
  const got = await readFixture<T | { failed: string }>("lend", fixture);
  if (!got) return undefined;
  return typeof got === "object" && got !== null && "failed" in got ? { failed: got.failed } : { data: got as T };
}

export const loadLend = (fixture: string) => (connected() ? page("/lend", "GET /api/lend", {}) : read<Lend>(fixture));
export const loadConfirm = (fixture: string) =>
  connected() ? page("/lend/confirm", "GET /api/lend/confirm", {}) : read<LendConfirm>(fixture);
