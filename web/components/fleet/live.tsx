"use client";
import { useLive } from "@/lib/live";

export function FleetLive({ jobs }: { jobs: boolean }) {
  useLive(jobs ? ["jobs"] : ["fleet", "jobs", "screen", "journal"]);
  return null;
}
