"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// A page asks labd again every minute while it is in view, and as it comes
// back into view: labd may drop an event without dropping the stream. The
// stream's events and its reconnects are the shell's to follow (ticket 150).
export function Refresh({ every = 60_000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(again, every);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [router, every]);
  return null;
}
