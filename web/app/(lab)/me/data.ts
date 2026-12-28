import { connected, read as page } from "@/lib/people/labd";
import { currentViewer } from "@/lib/labd/viewer";
import { browsers } from "@/lib/people/browsers";
import type { AccountData } from "@/components/me/types";
import { type Loaded, readFixture } from "@/lib/fixtures";

export async function load(fixture: string): Promise<Loaded<AccountData> | undefined> {
  if (connected()) {
    const result = await page("/me", "GET /api/me/account", {});
    if ("failed" in result) return result;
    return { data: { account: result.data, sessions: await browsers(await currentViewer()) } };
  }
  const read = await readFixture<AccountData | { failed: string }>("me", fixture);
  if (!read) return undefined;
  return "failed" in read ? { failed: read.failed } : { data: read };
}
