"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect } from "react";

export type LiveState = "connected" | "reconnecting" | "refresh-only";

// The pages that read each kind of change. A build can change the Builder's
// status; its log lines, like a Mac's live pictures, do not change Status.
export const touches = {
  device: ["device", "fleet", "jobs", "status"],
  job: ["job", "jobs", "fleet", "performance"],
  build: ["builds", "status"],
  buildlog: ["buildlog"],
  serial: ["serial"],
  screen: ["screen"],
  kevent: ["journal"],
} as const;
export type LiveKey = (typeof touches)[keyof typeof touches][number];

export const Connection = createContext<LiveState>("refresh-only");
export const Interests = createContext<Set<readonly LiveKey[]> | null>(null);
export const useLiveState = () => useContext(Connection);

// A page under the shell names the data it shows, e.g. useLive(["fleet", "jobs"]).
// Outside the provider it still follows the minute refresh.
export function useLive(keys: readonly LiveKey[] = []) {
  const interests = useContext(Interests);
  const router = useRouter();
  const keyList = keys.join(",");
  useEffect(() => {
    if (!interests) return;
    const shown = keyList ? keyList.split(",") as LiveKey[] : [];
    interests.add(shown);
    return () => { interests.delete(shown); };
  }, [interests, keyList]);
  useEffect(() => {
    if (interests) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      timer = setInterval(() => router.refresh(), 60_000);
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
  }, [router, interests]);
}
