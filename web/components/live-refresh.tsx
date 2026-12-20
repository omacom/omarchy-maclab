"use client";

import { useRouter } from "next/navigation";
import { type LiveSource, useLive } from "@/lib/live";

// LiveRefresh renders the page again from labd's answer when useLive says
// to: on the stream's events of the kinds named, on reconnect, and every
// minute while visible.
export function LiveRefresh({ source, kinds }: { source?: LiveSource; kinds?: string[] }) {
  const router = useRouter();
  useLive(() => router.refresh(), source, (kind) => !kinds || kinds.includes(kind));
  return null;
}
