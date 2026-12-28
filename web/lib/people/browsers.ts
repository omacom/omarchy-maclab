import type { BrowserSession } from "@/components/me/types";
import { signInOn } from "@/lib/auth/settings";
import type { Viewer } from "@/lib/labd/viewer";
import { whenDay } from "@/lib/when";

// Only the owning GitHub account's active sessions. Never read a session token.
export async function browsers(viewer: Viewer): Promise<BrowserSession[]> {
  if (!viewer.signedIn || !signInOn()) return [];
  const { auth } = await import("@/lib/auth/auth");
  const { adapter } = await (await auth()).$context;
  const owner = await adapter.findOne<{ userId: string }>({
    model: "account",
    select: ["userId"],
    where: [
      { field: "providerId", value: "github" },
      { field: "accountId", value: String(viewer.account) },
    ],
  });
  if (!owner) return [];
  const sessions = await adapter.findMany<{ id: string; createdAt: Date; updatedAt: Date }>({
    model: "session",
    select: ["id", "createdAt", "updatedAt"],
    where: [
      { field: "userId", value: owner.userId },
      { field: "expiresAt", operator: "gt", value: new Date() },
    ],
  });
  return sessions.map((s) => ({
    id: s.id,
    here: s.id === viewer.session,
    began: whenDay(new Date(s.createdAt).toISOString()),
    last_used: whenDay(new Date(s.updatedAt).toISOString()),
  }));
}
