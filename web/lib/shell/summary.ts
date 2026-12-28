import type { Schemas } from "@/lib/labd/contract";
import { hasFleet, navigation, offers } from "./navigation";

// Only the bar's fields travel to the render. The lists of Macs and Leases
// can grow without bound and have no place in a request header.
export const shellHeader = "x-lab-shell";

export function summary(me?: Schemas["MeAnswer"]) {
  const fleet = !!me && hasFleet(me);
  return {
    fleet,
    sections: navigation(me?.sections ?? null, fleet),
    handle: me?.person?.handle,
    role: me?.signed_in ? me.role : undefined,
    checkTerms: me?.marks.volunteer && offers(me, "/me"),
  };
}
