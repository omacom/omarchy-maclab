"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// labd may drop an event without dropping its stream, and a signed-out viewer
// gets none: a page that follows labd asks again every 60 s while it is seen,
// and at once when it is seen again (docs/plans/lab-web.md, "Live").
const every = 60_000;

export function RefreshWhileVisible() {
  const router = useRouter();
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      timer = setInterval(() => router.refresh(), every);
    };
    const turned = () => {
      if (document.visibilityState === "visible") {
        router.refresh();
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", turned);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", turned);
    };
  }, [router]);
  return null;
}
