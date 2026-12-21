import { callLabd } from "@/lib/labd/client";
import type { Viewer } from "@/lib/labd/viewer";
import { type Destination, offers } from "./navigation";

// Each section contributes only its destinations, never whole records.
export async function recordsFor(viewer: Viewer, from: Headers): Promise<Destination[]> {
  if (!viewer.signedIn) return [];
  const me = await callLabd(viewer, "GET /api/me", {}, from);
  if (!me.ok || !me.data.signed_in) return [];
  const [jobs, builds, people] = await Promise.all([
    // A Volunteer can see individual jobs without access to the Jobs list.
    callLabd(viewer, "GET /api/jobs", {}, from),
    offers(me.data, "/builds") && callLabd(viewer, "GET /api/builds", {}, from),
    offers(me.data, "/people") && callLabd(viewer, "GET /api/people", {}, from),
  ]);
  return [
    ...(me.data.macs ?? []).map(({ name }) => ({ label: "Mac · " + name, href: "/macs/" + encodeURIComponent(name) })),
    ...(jobs.ok ? (jobs.data ?? []) : []).map(({ id, spec }) => ({
      label: "Job · " + id + " · " + spec.device,
      href: "/jobs/" + encodeURIComponent(id),
    })),
    ...(builds && builds.ok ? (builds.data ?? []) : []).map(({ id, key }) => ({
      label: "Build · " + id + " · " + key,
      href: "/builds/" + encodeURIComponent(id),
    })),
    ...(people && people.ok ? (people.data.people ?? []) : [])
      .filter((p) => p.handle)
      .map((p) => ({
        label: "Person · @" + p.handle,
        href: "/people?open=" + p.account_id,
      })),
  ];
}
