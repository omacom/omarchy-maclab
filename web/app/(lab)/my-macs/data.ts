import { connected, read as page } from "@/lib/people/labd";
import type { MyMacsData } from "@/components/my-macs/types";
import { type Loaded, readFixture } from "@/lib/fixtures";

export async function load(fixture: string): Promise<Loaded<MyMacsData> | undefined> {
  if (connected()) {
    const result = await page("/my-macs", "GET /api/my-macs", {});
    if ("failed" in result) return result;
    const mine = result.data;
    return { data: { mine, hands: Object.fromEntries((mine.cards ?? []).map((c) => [c.name, c.done_compare])) } };
  }
  const read = await readFixture<MyMacsData | { failed: string }>("my-macs", fixture);
  if (!read) return undefined;
  return "failed" in read ? { failed: read.failed } : { data: read };
}
