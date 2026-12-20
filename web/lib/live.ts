"use client";

import { useEffect, useRef } from "react";

// What a page needs of the live stream: labd's events, and a sign that the
// stream came back after it broke. The shell (ticket 150) holds the one
// connection, the web's /live relay (ticket 145), and hands it to pages.
export type LiveSource = {
  subscribe(on: { event(kind: string, data: string): void; reconnected(): void }): () => void;
};

// every is how often a page asks again while it is visible: labd may drop an
// event without dropping the stream.
export const every = 60_000;

// useLive asks again (refresh) on each of the stream's events that wants
// says matter, when the stream reconnects, when the page becomes visible,
// and every minute while it is.
export function useLive(refresh: () => void, source?: LiveSource, wants: (kind: string, data: string) => boolean = () => true) {
  const latest = useRef({ refresh, wants });
  useEffect(() => {
    latest.current = { refresh, wants };
  });

  useEffect(() => {
    const ask = () => latest.current.refresh();
    let timer: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      clearInterval(timer);
      timer = document.visibilityState === "visible" ? setInterval(ask, every) : undefined;
    };
    const shown = () => {
      if (document.visibilityState === "visible") ask();
      tick();
    };
    tick();
    document.addEventListener("visibilitychange", shown);
    const unsubscribe = source?.subscribe({
      event: (kind, data) => {
        if (latest.current.wants(kind, data)) ask();
      },
      reconnected: ask,
    });
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", shown);
      unsubscribe?.();
    };
  }, [source]);
}
