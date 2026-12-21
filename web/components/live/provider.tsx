"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { withBase } from "@/lib/base-path";
import { Connection, Interests, type LiveKey, type LiveState, touches, useLive } from "@/lib/live";

// One EventSource for the shell. Only labd decides what it carries.
export function LiveProvider({ role, children }: { role?: string; children: ReactNode }) {
  useLive();
  const enabled = Boolean(role && role !== "Signed in, no role");
  const [interests] = useState(() => new Set<readonly LiveKey[]>());
  const [state, setState] = useState<LiveState>("reconnecting");
  const router = useRouter();

  useEffect(() => {
    if (!enabled) return;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const stop = new AbortController();
    let stable: ReturnType<typeof setTimeout> | undefined;
    let ceiling = 2000;
    let source: EventSource;
    let recovering = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      clearTimeout(pending);
      clearTimeout(deadline);
      deadline = undefined;
      if (document.visibilityState === "visible") router.refresh();
    };
    const refresh = () => {
      // Let a burst settle for 150 ms, but refresh at least once a second.
      deadline ??= setTimeout(flush, 1000);
      clearTimeout(pending);
      pending = setTimeout(flush, 150);
    };
    function connect() {
      source = new EventSource(withBase("/live"));
      source.addEventListener("open", () => {
        stable = setTimeout(() => { ceiling = 2000; }, 30_000);
        setState("connected");
        if (recovering) refresh();
        recovering = false;
      });
      source.addEventListener("error", () => {
        const closed = source.readyState === EventSource.CLOSED;
        source.close(); // Take over native retries too.
        clearTimeout(stable);
        recovering = true;
        setState("reconnecting");
        const delay = ceiling * (1 + Math.random()) / 2;
        ceiling = Math.min(60_000, ceiling * 2);
        retry = setTimeout(async function retryStream() {
          if (closed) {
            // EventSource hides the HTTP status. Check capacity without
            // opening another relay or disturbing a different tab.
            const check = await fetch(withBase("/live?capacity"), {
              signal: stop.signal,
            }).catch(() => undefined);
            if (stop.signal.aborted) return;
            if (check?.status === 429) {
              setState("refresh-only");
              retry = setTimeout(retryStream, 50_000 + Math.random() * 10_000);
              return;
            }
            refresh();
          }
          connect();
        }, delay);
      }, { once: true });
      for (const [kind, keys] of Object.entries(touches)) {
        source.addEventListener(kind, () => {
          for (const shown of interests) {
            if (keys.some((key) => shown.includes(key))) return refresh();
          }
        });
      }
    }
    connect();
    return () => {
      stop.abort();
      source.close();
      clearTimeout(stable);
      clearTimeout(retry);
      clearTimeout(deadline);
      clearTimeout(pending);
    };
  }, [enabled, interests, router]);

  return (
    <Connection value={enabled ? state : "refresh-only"}>
      <Interests value={interests}>{children}</Interests>
    </Connection>
  );
}
