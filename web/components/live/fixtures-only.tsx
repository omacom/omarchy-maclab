import { notFound } from "next/navigation";
import { fixturesOn } from "@/lib/fixtures";

// The layout of a page that reads fixtures (lib/fixtures.ts): without
// LAB_WEB_FIXTURES=1 the page is not found, here, before its loading state
// has answered 200.
export function FixturesOnly({ children }: { children: React.ReactNode }) {
  if (!fixturesOn()) notFound();
  return children;
}
