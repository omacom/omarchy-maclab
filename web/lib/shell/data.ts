import { cache } from "react";
import { headers } from "next/headers";
import { sessionStore } from "@/lib/labd/sessions";
import { callLabd } from "@/lib/labd/client";
import { currentViewer, signedOut, type Viewer } from "@/lib/labd/viewer";
import { basePath } from "@/lib/base-path";
import { shellHeader, summary } from "./summary";

// The layout and its not-found boundary share one read per request.
export const shellData = cache(async () => {
  const from = await headers();
  const viewer = await currentViewer();
  const forwarded = basePath === "/next" && viewer.signedIn && from.get(shellHeader);
  const { checkTerms, ...bar } = forwarded
    ? (JSON.parse(Buffer.from(forwarded, "base64url").toString()) as ReturnType<typeof summary>)
    : await readSummary(viewer, from);
  const account = checkTerms ? await callLabd(viewer, "GET /api/me/account", {}, from) : undefined;
  return { ...bar, terms: account?.ok ? (account.data.terms ?? undefined) : undefined };
});

async function readSummary(viewer: Viewer, from: Headers) {
  let answer = await callLabd(viewer, "GET /api/me", {}, from);
  if (!answer.ok && viewer.signedIn && (answer.refusal.kind === "session ended" || answer.refusal.kind === "blocked")) {
    await sessionStore().deleteSession(viewer.session);
    answer = await callLabd(signedOut, "GET /api/me", {}, from);
  }
  return summary(answer.ok ? answer.data : undefined);
}

type Data = Awaited<ReturnType<typeof shellData>>;
export type ShellData = Partial<Data> & Pick<Data, "sections">;
