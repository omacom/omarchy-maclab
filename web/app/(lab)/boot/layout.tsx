import type { ReactNode } from "react";
import { playedOnly } from "@/lib/fixture-labd";

// Fixtures, or nothing: the page is "not found" in a build that reads none.
export default function PlayedLayout({ children }: { children: ReactNode }) {
  playedOnly();
  return children;
}
