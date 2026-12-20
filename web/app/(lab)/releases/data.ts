// Releases, from labd: every Release whose manifest is frozen, one opened in
// place (GET /api/releases?open=, ticket 174's, as labd's own page shows it),
// a verdict (POST /api/installed/{release}/verdict) and a Promotion (POST
// /api/installed/{release}/promote, sent the Mac's passed Installed run that
// GET /api/installed names). Each write asks twice: labd states what it would
// do, then does it. labd is played from web/test/fixtures/releases/ until the
// labd client (ticket 143) asks the real one.

import {
  answer,
  type Called,
  type FixtureState,
  fixtureState,
  fixtureViewer,
  me,
  type ViewerKind,
  viewers,
} from "@/lib/fixture-labd";
import type { Release, ReleaseAnswer, ReleaseOpen, ReleasesData } from "@/lib/shapes";
import installed from "@/test/fixtures/releases/installed.json";
import o1a from "@/test/fixtures/releases/open-2026.11.3.admin.json";
import o1t from "@/test/fixtures/releases/open-2026.11.3.m-team.json";
import o1m from "@/test/fixtures/releases/open-2026.11.3.maintainer.json";
import o2a from "@/test/fixtures/releases/open-2026.12.0-rc2.admin.json";
import o2t from "@/test/fixtures/releases/open-2026.12.0-rc2.m-team.json";
import o2m from "@/test/fixtures/releases/open-2026.12.0-rc2.maintainer.json";
import o3a from "@/test/fixtures/releases/open-2026.12.1.admin.json";
import o3t from "@/test/fixtures/releases/open-2026.12.1.m-team.json";
import o3m from "@/test/fixtures/releases/open-2026.12.1.maintainer.json";
import refusals from "@/test/fixtures/releases/refusals.json";
import rows from "@/test/fixtures/releases/rows.json";

// Who labd answers Releases and a verdict (x-lab-viewers), and a Promotion.
export const mTeamUp: readonly ViewerKind[] = ["m-team", "maintainer", "admin"];
export const maintainers: readonly ViewerKind[] = ["maintainer", "admin"];

// Who holds a Lease on which Mac, as the viewers' own answers (/api/me) say.
const leases: Record<string, { holder: string; expires: string }> = Object.fromEntries(
  viewers.flatMap((v) => (me(v).leases ?? []).map((l) => [l.mac, l])),
);

type Seen = "m-team" | "maintainer" | "admin";
const opened: Record<string, Record<Seen, ReleaseOpen>> = {
  "2026.11.3": { "m-team": o1t, maintainer: o1m, admin: o1a },
  "2026.12.0-rc2": { "m-team": o2t, maintainer: o2m, admin: o2a },
  "2026.12.1": { "m-team": o3t, maintainer: o3m, admin: o3a },
};

export async function load({
  viewer = fixtureViewer(),
  open,
  state = fixtureState(),
}: { viewer?: ViewerKind; open?: string; state?: FixtureState } = {}): Promise<Called<ReleasesData>> {
  return answer(
    viewer,
    mTeamUp,
    () => ({
      Refused: "",
      Rows: (state === "empty" ? [] : rows).map((r) =>
        r.Name === open ? { ...r, Path: "/releases", Open: opened[r.Name]?.[viewer as Seen] ?? null } : r,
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
  if (fixtures === "refusing") return { ok: false, status: 403, sentence: refusals.verdict };
  if (!write.body.note.trim()) return { ok: false, status: 422, sentence: "A verdict needs a note every time: say why." };
  // labd's rule of who records, changes and revokes a verdict
  // (internal/server/releases.go), as its sentences say it.
  const maintainer = viewer === "maintainer" || viewer === "admin";
  const now = (installed as Release[]).find((r) => r.name === release);
  const last = opened[release]?.maintainer.History?.[0];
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
  const handle = me(viewer).person?.handle ?? "";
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
  const kept = await answer(viewer, mTeamUp, () => (installed as Release[]).find((r) => r.name === release), fixtures === "refusing" ? "" : fixtures);
  if (!kept.ok) return kept;
  const job = kept.data?.macs?.find((m) => m.mac === mac)?.passed_run ?? "";
  const write = promoteWrite(release, mac, job, confirm);
  const said = await answer(viewer, maintainers, () => null, fixtures === "refusing" ? "" : fixtures);
  if (!said.ok) return said;
  if (fixtures === "refusing") return { ok: false, status: 403, sentence: refusals.promote };
  if (!job) return { ok: false, status: 409, sentence: `${mac} has no passed Installed run of Release ${release}: a Promotion needs one.` };
  // The Lease rule (fenceLocked in internal/server/may.go): under the
  // person's own Lease; Admin also on a free Mac; under another's, nobody.
  const handle = me(viewer).person?.handle ?? "";
  const lease = leases[mac];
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
