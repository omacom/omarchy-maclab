import { hasLabd, viewerAhead, missingRecord } from "@/lib/labd/ahead";
import { callLabd, type Called } from "@/lib/labd/client";

// The proxy must know the status before a loading boundary flushes.
// Leave expired sessions and unavailability to the page's normal handling.
export async function fleetMissing(path: string, from: Headers) {
  if (!hasLabd()) return true;
  const viewer = await viewerAhead(from);
  if (!viewer.signedIn) return false;
  const [, area, raw, extra] = path.split("/");
  if (extra !== undefined) return true;
  let id = "";
  try {
    id = decodeURIComponent(raw ?? "");
  } catch {
    return true;
  }
  if (id.includes("/") || id === "." || id === "..") return true;
  if ((area === "macs" && !id) || (area === "fleet" && id)) return true;
  let got: Called<unknown> =
    area === "macs"
      ? await callLabd(viewer, "GET /api/macs/{name}", { params: { name: id } }, from)
      : area === "jobs"
        ? id
          ? await callLabd(viewer, "GET /api/jobs/{id}/view", { params: { id } }, from)
          : await callLabd(viewer, "GET /api/job-list", {}, from)
        : await callLabd(viewer, "GET /api/macs", {}, from);
  if (area === "fleet" && missingRecord(got)) got = await callLabd(viewer, "GET /api/fleet-own", {}, from);
  return missingRecord(got);
}
