import { cache } from "react";
import { headers } from "next/headers";
import { sessionStore } from "@/lib/labd/sessions";
import { callLabd } from "@/lib/labd/client";
import { currentViewer, signedOut } from "@/lib/labd/viewer";
import { navigation, offers, previewAllowed } from "./navigation";

// The layout and its not-found boundary share one read per request.
export const shellData = cache(async () => {
  const from = await headers();
  const viewer = await currentViewer();
  let answer = await callLabd(viewer, "GET /api/me", {}, from);
  if (!answer.ok && viewer.signedIn && (answer.refusal.kind === "session ended" || answer.refusal.kind === "blocked")) {
    await sessionStore().deleteSession(viewer.session);
    answer = await callLabd(signedOut, "GET /api/me", {}, from);
  }
  const me = answer.ok ? answer.data : undefined;
  const account =
    me?.marks.volunteer && offers(me, "/me") ? await callLabd(viewer, "GET /api/me/account", {}, from) : undefined;
  return {
    preview: me && previewAllowed(me),
    sections: navigation(me?.sections ?? null),
    handle: me?.person?.handle,
    role: me?.signed_in ? me.role : undefined,
    terms: account?.ok ? (account.data.terms ?? undefined) : undefined,
  };
});

type Data = Awaited<ReturnType<typeof shellData>>;
export type ShellData = Partial<Data> & Pick<Data, "sections">;
