"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Every page refetches every 60 s while it is visible, and at once when it
// becomes visible again after that long, because labd may drop an event
// without dropping the stream. The live stream's own refetches come with
// the shell (#150).
export function Refresh({ every = 60_000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - last < every) return;
      last = Date.now();
      router.refresh();
    };
    const timer = setInterval(tick, Math.min(every, 5_000));
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [every, router]);
  return null;
}
