import { headers } from "next/headers";
import { fixturesOn, readFixture } from "@/lib/fixtures";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import type { Schemas } from "@/lib/labd/contract";
import { currentViewer } from "@/lib/labd/viewer";

// Status's data: GET /api/status (api/openapi.yaml, Status), asked of labd,
// or read from a fixture (lib/fixtures.ts) where LAB_WEB_FIXTURES=1 says so.
export type StatusPart = Schemas["StatusPart"];
export type Status = Schemas["Status"];

// What the page shows: labd's answer, its sentence when it refuses, or the
// Dark page when it cannot be reached.
export type StatusView = { kind: "status"; status: Status } | { kind: "refused"; sentence: string } | { kind: "dark" };

// The page's data, or undefined for "not found" (a fixture the tests lack).
export async function load(): Promise<StatusView | undefined> {
  if (fixturesOn()) {
    const status = (await readFixture("status", "parts")) as Status | undefined;
    return status && { kind: "status", status };
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "GET /api/status", {}, await headers());
  if (!called.ok && called.refusal.kind === "unreachable") return { kind: "dark" };
  const shown = await forPage(called, viewer, "/status");
  return "sentence" in shown ? { kind: "refused", sentence: shown.sentence } : { kind: "status", status: shown.data };
}
