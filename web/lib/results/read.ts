import { existsSync } from "node:fs";
import { headers } from "next/headers";
import { signInOn } from "@/lib/auth/settings";
import { forPage } from "@/lib/labd/answer";
import { callLabd, labdSocket, type Called } from "@/lib/labd/client";
import { currentViewer, signedOut, type Viewer } from "@/lib/labd/viewer";
import type { Search } from "./played";

// A standalone build with neither a configured lab nor its default socket
// keeps the fixture pages closed. A configured lab that goes dark is an error.
function connected() {
  return signInOn() || !!process.env.LAB_WEB_LABD_SOCKET || existsSync(labdSocket());
}

export function filters(search: Search, keys: string[]) {
  return Object.fromEntries(keys.flatMap((key) => {
    const raw = search[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return value ? [[key, value]] : [];
  }));
}

export async function read<T>(back: string, ask: (viewer: Viewer, from: Headers) => Promise<Called<T>>) {
  if (!connected()) return null;
  const viewer = await currentViewer();
  const called = await ask(viewer, await headers());
  if (!called.ok && called.refusal.kind === "refused" && called.refusal.status === 403) return null;
  const answer = await forPage(called, viewer, back);
  if ("sentence" in answer) throw new Error(answer.sentence);
  return answer.data;
}

// Only records and the restricted list can be missing. Ask before streaming,
// using the browser's session from the proxy request, never a query parameter.
export async function missingResult(path: string, from: Headers) {
  if (!connected()) return true;
  const match = /^\/results\/(compares|reports|features|models)(?:\/([^/]+))?$/.exec(path);
  if (!match || (!match[2] && match[1] !== "compares")) return false;
  let id: string;
  try {
    id = decodeURIComponent(match[2] ?? "");
  } catch {
    return true;
  }
  const viewer = signInOn() ? await (await import("@/lib/auth/session")).viewerOf(from) : signedOut;
  const ask = () => {
    switch (match[1]) {
      case "reports": return callLabd(viewer, "GET /api/results/reports/{id}", { params: { id } }, from);
      case "features": return callLabd(viewer, "GET /api/features/{id}", { params: { id } }, from);
      case "models": return callLabd(viewer, "GET /api/models/{board}", { params: { board: id } }, from);
      default: return id ? callLabd(viewer, "GET /api/compares/{id}", { params: { id } }, from)
        : callLabd(viewer, "GET /api/compares", {}, from);
    }
  };
  const answer = await ask();
  return !answer.ok && answer.refusal.kind === "refused" && [403, 404].includes(answer.refusal.status);
}
