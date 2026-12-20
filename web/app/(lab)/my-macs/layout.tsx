import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { fixturesOn } from "@/lib/fixtures";

// Until the web calls labd (ticket 143) these pages play labd from fixtures,
// and only where LAB_WEB_FIXTURES=1: anywhere else they are not found. The
// check is here, above the page's loading state, so that the answer is a 404
// and not a page that streams one.
export default function Played({ children }: { children: ReactNode }) {
  if (!fixturesOn()) notFound();
  return children;
}
