import parts from "@/test/fixtures/status/parts.json";

// Status's data: GET /api/status (api/openapi.yaml, Status). It is read from
// a fixture until the web calls labd (ticket 143).
export type StatusPart = { name: string; state: string; text: string };
export type Status = { looked: string; parts: StatusPart[] | null };

// What the page shows: labd's answer, its sentence when it refuses, or the
// Dark page when it cannot be reached.
export type StatusView = { kind: "status"; status: Status } | { kind: "refused"; sentence: string } | { kind: "dark" };

export async function load(): Promise<StatusView> {
  return { kind: "status", status: parts };
}
