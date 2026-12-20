// When the web starts: a process that signs people in brings its sign-in
// store up to date and asks labd for cuts, at once and then twice a minute
// (lib/labd/sessions.ts).

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { signInOn } = await import("@/lib/auth/settings");
  if (!signInOn()) return;
  const { startSignIn } = await import("@/lib/auth/start");
  await startSignIn();
}
