// Until the web's labd client (ticket 143) and its sign-in (ticket 144) land,
// a page reads labd's answers from web/test/fixtures/, as labd would answer
// one kind of viewer. LAB_WEB_FIXTURE_VIEWER names the kind (signed out when
// unset), and LAB_WEB_FIXTURE_STATE asks for an empty lab, labd not answering
// or a slow answer. Each route's data.ts is the one place that reads them.

export const viewerKinds = ["signed-out", "no-role", "volunteer", "m-team", "maintainer", "admin"] as const;
export type ViewerKind = (typeof viewerKinds)[number];

export function fixtureViewer(): ViewerKind {
  const v = process.env.LAB_WEB_FIXTURE_VIEWER ?? "";
  return (viewerKinds as readonly string[]).includes(v) ? (v as ViewerKind) : "signed-out";
}

export type FixtureState = "" | "empty" | "error" | "slow";

export async function fixtureState(): Promise<FixtureState> {
  const s = process.env.LAB_WEB_FIXTURE_STATE ?? "";
  if (s === "slow") await new Promise((done) => setTimeout(done, 5000));
  return s === "empty" || s === "error" || s === "slow" ? s : "";
}
