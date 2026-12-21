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
    let source: EventSource;
    let recovering = false;
    const refresh = () => {
      clearTimeout(pending);
      pending = setTimeout(() => {
        if (document.visibilityState === "visible") router.refresh();
      }, 150);
    };
    function connect() {
      source = new EventSource(withBase("/live"));
      source.addEventListener("open", () => {
        setState("connected");
        if (recovering) refresh();
        recovering = false;
      });
      source.addEventListener("error", () => {
        recovering = true;
        setState("reconnecting");
        // An HTTP refusal stops native retries. Ask for the viewer again:
        // a cut or lost role switches the page to refresh-only.
        if (source.readyState === EventSource.CLOSED) {
          refresh();
          retry = setTimeout(connect, 5000);
        }
      });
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
      source.close();
      clearTimeout(retry);
      clearTimeout(pending);
    };
  }, [enabled, interests, router]);

  return (
    <Connection value={enabled ? state : "refresh-only"}>
      <Interests value={interests}>{children}</Interests>
    </Connection>
  );
}
