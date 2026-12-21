"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useTransition } from "react";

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

export const LiveRequest = createContext<ReturnType<typeof useRefreshQueue> | null>(null);

// A refresh returns no response. Its transition stays pending until the new
// page commits. Keep one request behind it, even if the stream stays busy.
function useRefreshQueue() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const waiting = useRef<"live" | "now" | null>(null);
  const busy = useRef(false);
  const nextStart = useRef(0);
  const run = useCallback((kind: "live" | "now") => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (document.visibilityState !== "visible") return;
    if (busy.current) {
      if (waiting.current !== "now") waiting.current = kind;
      return;
    }
    if (kind === "live") nextStart.current = performance.now() + 1200;
    busy.current = true;
    start(() => router.refresh());
  }, [router]);
  const flush = useCallback(() => run("now"), [run]);
  useEffect(() => {
    if (pending) return;
    busy.current = false;
    if (waiting.current) {
      const kind = waiting.current;
      waiting.current = null;
      run(kind);
    }
  }, [pending, run]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const request = useCallback(() => {
    if (waiting.current || timer.current !== undefined || document.visibilityState !== "visible") return;
    // Batch from the first change. A slow transition can outlast the interval.
    const delay = Math.max(150, Math.ceil(nextStart.current - performance.now()));
    timer.current = setTimeout(() => run("live"), delay);
  }, [run]);
  return useMemo(() => ({ flush, request }), [flush, request]);
}

// A page under the shell names the data it shows, e.g. useLive(["fleet", "jobs"]).
// Outside the provider it still follows the minute refresh.
export function useLiveQueue(keys: readonly LiveKey[] = []) {
  const interests = useContext(Interests);
  const shared = useContext(LiveRequest);
  const local = useRefreshQueue();
  const { flush } = local;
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
      timer = setInterval(flush, 60_000);
    };
    const turned = () => {
      if (document.visibilityState === "visible") {
        flush();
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
  }, [flush, interests]);
  return shared ?? local;
}

export function useLive(keys: readonly LiveKey[] = []) {
  return useLiveQueue(keys).request;
}

// Actions ask immediately, sharing the shell's pending transition.
export function useRefresh() {
  const shared = useContext(LiveRequest);
  const router = useRouter();
  return shared?.flush ?? router.refresh;
}
