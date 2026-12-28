import { headers } from "next/headers";
import { redirect } from "next/navigation";
export { hasLabd as connected } from "@/lib/labd/ahead";
import type { Answer } from "@/lib/answer";
import { forPage, forWrite } from "@/lib/labd/answer";
import { callLabd, type Called } from "@/lib/labd/client";
import type { Route } from "@/lib/labd/contract";
import { currentViewer, signInPage, type Viewer } from "@/lib/labd/viewer";

export async function pageData<T>(called: Called<T>, viewer: Viewer, back: string): Promise<Answer<T>> {
  const shown = await forPage(called, viewer, back);
  return "data" in shown ? { kind: "ok", data: shown.data } : { kind: "error", sentence: shown.sentence };
}

export async function reading(back: string) {
  const viewer = await currentViewer();
  if (!viewer.signedIn) redirect(signInPage(back));
  return { viewer, from: await headers() };
}

export async function write<R extends Route>(back: string, route: R, takes: Parameters<typeof callLabd<R>>[2]) {
  const { viewer, from } = await reading(back);
  return forWrite(await callLabd(viewer, route, takes, from), viewer, back);
}
