"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// A page fetches itself again every 60 seconds while it is visible, and as
// soon as it is shown again. The live stream's events and its reconnects
// come with the shell (ticket 150), which calls the same refresh.
export function useLive(every = 60_000) {
  const router = useRouter();
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    const timer = setInterval(() => visible() && router.refresh(), every);
    const shown = () => visible() && router.refresh();
    document.addEventListener("visibilitychange", shown);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [router, every]);
}
