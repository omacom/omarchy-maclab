"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useLive } from "@/lib/live";

// What a page needs of the live stream: labd's events, and a sign that the
// stream came back after it broke. The shell (ticket 150) holds the one
// connection, the web's /live relay (ticket 145), and hands it to pages.
export type LiveSource = {
  subscribe(on: { event(kind: string, data: string): void; reconnected(): void }): () => void;
};

// LiveRefresh renders the page again from labd's answer: every minute while
// it is visible and when it is shown again (useLive), and on the stream's
// events of the kinds named and its reconnects.
export function LiveRefresh({ source, kinds }: { source?: LiveSource; kinds?: ("job" | "device")[] }) {
  const router = useRouter();
  useLive(source ? [] : kinds);
  const wanted = useRef(kinds);
  useEffect(() => {
    wanted.current = kinds;
  });
  useEffect(
    () =>
      source?.subscribe({
        event: (kind) => {
          if (!wanted.current || wanted.current.some((k) => k === kind)) router.refresh();
        },
        reconnected: () => router.refresh(),
      }),
    [source, router],
  );
  return null;
}
