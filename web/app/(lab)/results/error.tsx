"use client";

import { Failed } from "@/components/results/states";

// What labd failed to answer, in the theme, with a way to ask again.
export default function ResultsError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <Failed retry={reset} />;
}
