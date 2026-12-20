import { notFound } from "next/navigation";
import { fixturesOn } from "@/lib/fixtures";

// Until the web's labd client (ticket 143) answers, these pages read only
// fixtures: without them (lib/fixtures.ts) the route is not found, before
// anything of it is sent.
export default function FixturesOnly({ children }: { children: React.ReactNode }) {
  if (!fixturesOn()) notFound();
  return children;
}
