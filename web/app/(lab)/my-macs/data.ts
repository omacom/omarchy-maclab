import type { MyMacsData } from "@/components/my-macs/types";
import { type Loaded, readFixture } from "@/lib/fixtures";

// My Macs' data: GET /api/my-macs, and for each card the Compare that waits
// for a person at the Mac (GET /api/macs/{name}, its Hands). It comes from
// web/test/fixtures/my-macs/ until the web's client (ticket 143) calls labd;
// undefined where neither answers, and the page is then not found.
export async function load(fixture: string): Promise<Loaded<MyMacsData> | undefined> {
  const read = await readFixture<MyMacsData | { failed: string }>("my-macs", fixture);
  if (!read) return undefined;
  return "failed" in read ? { failed: read.failed } : { data: read };
}
