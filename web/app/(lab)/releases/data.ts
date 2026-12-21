import { headers } from "next/headers";
import { fixturesOn, forPage as playedPage } from "@/lib/fixture-labd";
import { forPage } from "@/lib/labd/answer";
import { callLabd } from "@/lib/labd/client";
import { currentViewer } from "@/lib/labd/viewer";
import {
  answer,
  type Called,
  type FixtureState,
  fixture,
  fixtureState,
  fixtureViewer,
  held,
  me,
  type ViewerKind,
  viewers,
} from "@/lib/fixture-labd";
import type { Release, ReleaseAnswer, ReleaseOpen, ReleaseRow, ReleasesData } from "@/lib/shapes";

// Who labd answers Releases and a verdict (x-lab-viewers), and a Promotion.
export const mTeamUp: readonly ViewerKind[] = ["m-team", "maintainer", "admin"];
export const maintainers: readonly ViewerKind[] = ["maintainer", "admin"];

// Who holds a Lease on which Mac, as the viewers' own answers (/api/me) say.
async function leaseOf(mac: string) {
  for (const v of viewers) {
    const lease = ((await me(v)).leases ?? []).find((l) => l.mac === mac);
    if (lease) return lease;
  }
}

// A Release opened, as labd shows it to this kind of viewer.
const opened = (release: string, viewer: ViewerKind) =>
  /^[\w.-]+$/.test(release) ? fixture<ReleaseOpen>("releases", `open-${release}.${viewer}`) : Promise.resolve(undefined);
const installed = () => held<Release[]>("releases", "installed");

export async function load({
  viewer = fixtureViewer(),
  open,
  state = fixtureState(),
}: { viewer?: ViewerKind; open?: string; state?: FixtureState } = {}): Promise<Called<ReleasesData>> {
  return answer(
    viewer,
    mTeamUp,
    async () => ({
      Refused: "",
      Rows: await Promise.all(
        (state === "empty" ? [] : await held<ReleaseRow[]>("releases", "rows")).map(async (r) =>
          r.Name === open ? { ...r, Path: "/releases", Open: (await opened(r.Name, viewer)) ?? null } : r,
        ),
      ),
    }),
    state,
  );
}

export type Verdict = "qualified" | "not_qualified" | "revoked";

const verdictWords: Record<Verdict, string> = { qualified: "qualified", not_qualified: "not qualified", revoked: "revoked" };

// The requests the page's writes send labd.
export const verdictWrite = (release: string, state: Verdict, note: string, confirm: boolean) => ({
  route: "POST /api/installed/{release}/verdict",
  target: `/api/installed/${encodeURIComponent(release)}/verdict`,
  body: { state, note, confirm },
});

export const promoteWrite = (release: string, device: string, job: string, confirm: boolean) => ({
  route: "POST /api/installed/{release}/promote",
  target: `/api/installed/${encodeURIComponent(release)}/promote`,
  body: { device, job, confirm },
});

export async function verdict(
  viewer: ViewerKind,
  release: string,
  state: Verdict,
  note: string,
  confirm: boolean,
  fixtures: FixtureState = fixtureState(),
): Promise<Called<ReleaseAnswer>> {
  const write = verdictWrite(release, state, note, confirm);
  const said = await answer(viewer, mTeamUp, () => null, fixtures === "refusing" ? "" : fixtures);
  if (!said.ok) return said;
  if (fixtures === "refusing") return { ok: false, status: 403, sentence: (await held<Record<string, string>>("releases", "refusals")).verdict };
  if (!write.body.note.trim()) return { ok: false, status: 422, sentence: "A verdict needs a note every time: say why." };
  // labd's rule of who records, changes and revokes a verdict
  // (internal/server/releases.go), as its sentences say it.
  const maintainer = viewer === "maintainer" || viewer === "admin";
  const now = (await installed()).find((r) => r.name === release);
  const last = (await opened(release, "maintainer"))?.History?.[0];
  const refuse = (status: number, sentence: string): Called<ReleaseAnswer> => ({ ok: false, status, sentence });
  if (state === "revoked" && !maintainer) return refuse(403, "only a Maintainer revokes a verdict");
  if (state === "revoked" && !last) return refuse(409, `Release ${release} has no verdict to revoke`);
  if (state === "revoked" && now?.state === "revoked") return refuse(409, `Release ${release}'s verdict is already revoked`);
  if (last && !maintainer)
    return refuse(
      403,
      `Release ${release} already has a verdict (${last.State.Words}, by @${last.By}): only a Maintainer changes it, revokes it or records one again`,
    );
  if (state === "qualified" && !now?.macs?.some((m) => m.passed_run))
    return refuse(409, `Release ${release} has no passed Installed run, so it cannot be recorded as qualified`);
  if (write.body.confirm) return { ok: true, data: {} };
  const handle = (await me(viewer)).person?.handle ?? "";
  const what =
    state === "revoked" ? `Revoke the verdict on Release ${release}` : `Record "${verdictWords[state]}" for Release ${release}`;
  return { ok: true, data: { confirm: `${what} as @${handle}, with the note "${note}"?`, warnings: [] } };
}

export async function promote(
  viewer: ViewerKind,
  release: string,
  mac: string,
  confirm: boolean,
  fixtures: FixtureState = fixtureState(),
): Promise<Called<{ confirm: string; warnings: string[] | null } | { promoted: string }>> {
  // The Mac's passed Installed run of the Release, as labd keeps it.
  const kept = await answer(viewer, mTeamUp, async () => (await installed()).find((r) => r.name === release), fixtures === "refusing" ? "" : fixtures);
  if (!kept.ok) return kept;
  const job = kept.data?.macs?.find((m) => m.mac === mac)?.passed_run ?? "";
  const write = promoteWrite(release, mac, job, confirm);
  const said = await answer(viewer, maintainers, () => null, fixtures === "refusing" ? "" : fixtures);
  if (!said.ok) return said;
  if (fixtures === "refusing") return { ok: false, status: 403, sentence: (await held<Record<string, string>>("releases", "refusals")).promote };
  if (!job) return { ok: false, status: 409, sentence: `${mac} has no passed Installed run of Release ${release}: a Promotion needs one.` };
  // The Lease rule (fenceLocked in internal/server/may.go): under the
  // person's own Lease; Admin also on a free Mac; under another's, nobody.
  const handle = (await me(viewer)).person?.handle ?? "";
  const lease = await leaseOf(mac);
  const holder = lease?.holder;
  if (lease && holder !== handle)
    return {
      ok: false,
      status: 409,
      sentence: `${mac} is leased by @${holder} until ${lease.expires.slice(11, 19)}; its holder does that, or a Maintainer ends the Lease first (\`lab release ${mac} --force\`)`,
    };
  if (!holder && viewer !== "admin")
    return { ok: false, status: 403, sentence: `@${handle} needs their own Lease on ${mac} for a Promotion: \`lab lease ${mac}\`` };
  if (write.body.confirm) return { ok: true, data: { promoted: mac } };
  return {
    ok: true,
    data: {
      confirm: `Promote ${mac} from Release ${release} as @${handle}? Its Installed run ${job} passed; kernel 7.2.0-aurora1 becomes its Known-good.`,
      warnings: [],
    },
  };
}

export async function readPage(back: string, open: string | undefined) {
  if (fixturesOn()) {
    const viewer = fixtureViewer();
    return playedPage(await load({ viewer, open }), viewer, back);
  }
  const viewer = await currentViewer();
  const called = await callLabd(viewer, "GET /api/releases", { query: { open } }, await headers());
  return forPage(called, viewer, back);
}
