"use client";

import { Button } from "@/components/ui/button";

export default function PageError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto grid max-w-3xl justify-items-start gap-4 px-(--shell-gutter) pt-(--page-top)">
      <h1 className="text-page-title">The page could not be shown</h1>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
