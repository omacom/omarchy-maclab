"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const two = (n: number) => String(n).padStart(2, "0");

// hms is a length of time as the design's Elapsed column says it: 01:27:14.
export function hms(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

// How long a job has run, counting on from when labd answered.
export function Elapsed({ since, at }: { since: string; at: string }) {
  const [now, setNow] = useState(() => Date.parse(at));
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const start = Date.parse(since);
  if (Number.isNaN(start)) return null;
  return (
    <time dateTime={since} className="font-mono text-id text-muted-foreground">
      {hms(now - start)}
    </time>
  );
}

// "Updated just now", and a button that asks labd again. A new answer is a
// new key, so its clock starts again.
export function Updated({ at }: { at: string }) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.parse(at));
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const min = Math.floor((now - Date.parse(at)) / 60_000);
  return (
    <span className="inline-flex items-center gap-2">
      <span>{min < 1 ? "Updated just now" : `Updated ${min} min ago`}</span>
      <Button variant="ghost" size="icon" aria-label="Ask the lab again" onClick={() => router.refresh()}>
        <RefreshCw aria-hidden="true" />
      </Button>
    </span>
  );
}
