// What People is made of, from labd: who the viewer is (GET /api/me), everyone
// the lab knows (GET /api/people) and the person opened (GET /api/people/{id}),
// and the writes of the page. labd is played from web/test/fixtures/people/
// until the labd client (ticket 143) asks the real one.

import {
  answer,
  type Called,
  type FixtureState,
  fixtureState,
  fixtureViewer,
  me,
  type ViewerKind,
  written,
} from "@/lib/fixture-labd";
import type { MeAnswer, PeopleShown, PersonOpened } from "@/lib/shapes";
import people from "@/test/fixtures/people/people.json";
import peopleAdmin from "@/test/fixtures/people/people.admin.json";
import peopleEmpty from "@/test/fixtures/people/people.empty.json";
import person1001 from "@/test/fixtures/people/person-1001.json";
import person1001Admin from "@/test/fixtures/people/person-1001.admin.json";
import person1002 from "@/test/fixtures/people/person-1002.json";
import person1002Admin from "@/test/fixtures/people/person-1002.admin.json";
import person1003 from "@/test/fixtures/people/person-1003.json";
import person1003Admin from "@/test/fixtures/people/person-1003.admin.json";
import person1004 from "@/test/fixtures/people/person-1004.json";
import person1004Admin from "@/test/fixtures/people/person-1004.admin.json";
import person1005 from "@/test/fixtures/people/person-1005.json";
import person1006 from "@/test/fixtures/people/person-1006.json";
import person1007 from "@/test/fixtures/people/person-1007.json";
import person1007Admin from "@/test/fixtures/people/person-1007.admin.json";
import person1008 from "@/test/fixtures/people/person-1008.json";
import person1009 from "@/test/fixtures/people/person-1009.json";
import refusals from "@/test/fixtures/people/refusals.json";

export type PeopleView = { me: MeAnswer; people: PeopleShown; open: PersonOpened | null };

// Who labd answers People: the routes' x-lab-viewers.
const maintainers: readonly ViewerKind[] = ["maintainer", "admin"];

const opened: Record<string, { maintainer: PersonOpened; admin: PersonOpened }> = {
  "1001": { maintainer: person1001, admin: person1001Admin },
  "1002": { maintainer: person1002, admin: person1002Admin },
  "1003": { maintainer: person1003, admin: person1003Admin },
  "1004": { maintainer: person1004, admin: person1004Admin },
  "1005": { maintainer: person1005, admin: person1005 },
  "1006": { maintainer: person1006, admin: person1006 },
  "1007": { maintainer: person1007, admin: person1007Admin },
  "1008": { maintainer: person1008, admin: person1008 },
  "1009": { maintainer: person1009, admin: person1009 },
};

const personOf = (viewer: ViewerKind, id: string): PersonOpened | undefined =>
  opened[id]?.[viewer === "admin" ? "admin" : "maintainer"];

export async function load({
  viewer = fixtureViewer(),
  open,
  state = fixtureState(),
}: { viewer?: ViewerKind; open?: string; state?: FixtureState } = {}): Promise<Called<PeopleView>> {
  const list = await answer<PeopleShown>(
    viewer,
    maintainers,
    () => (state === "empty" ? peopleEmpty : viewer === "admin" ? peopleAdmin : people),
    state,
  );
  if (!list.ok) return list;
  // A person labd does not know opens nothing, as on labd's own page.
  let one: PersonOpened | null = null;
  if (open && state !== "empty") {
    const found = await answer(viewer, maintainers, () => personOf(viewer, open), state);
    one = found.ok ? (found.data ?? null) : null;
  }
  return { ok: true, data: { me: me(viewer), people: list.data, open: one } };
}

// The page's writes, each the route it calls; value is what its one field
// holds: a handle, a reason, a cap, a why.
export type PeopleAct =
  | { kind: "mark"; as: "m-team" | "invite" }
  | {
      kind:
        | "m-team"
        | "m-team-remove"
        | "maintainer"
        | "maintainer-remove"
        | "approve"
        | "decline"
        | "cap"
        | "block"
        | "unblock"
        | "forget"
        | "end-all";
      id: number;
      handle: string;
    }
  | { kind: "revoke"; id: number; handle: string; token: number; name: string }
  | { kind: "sign-out"; id: number; handle: string; signin: number }
  | { kind: "end-lease" | "end-enrollment"; id: number; handle: string; mac: string };

export type Write = { route: string; target: string; body?: Record<string, unknown> };

// The request a write sends labd: the route, its address, and its body, with
// confirm where labd asks twice.
export function writeOf(act: PeopleAct, value: string, confirm: boolean): Write {
  const at = (route: string, params: Record<string, string | number>) => ({
    route,
    target: route.slice(5).replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(String(params[name]))),
  });
  switch (act.kind) {
    case "mark":
      return { ...at("POST /api/people/mark", {}), body: { handle: value, as: act.as } };
    case "m-team":
      return at("POST /api/people/{id}/m-team", act);
    case "maintainer":
      return at("POST /api/people/{id}/maintainer", act);
    case "approve":
      return at("POST /api/people/{id}/request/approve", act);
    case "unblock":
      return at("POST /api/people/{id}/unblock", act);
    case "decline":
      return { ...at("POST /api/people/{id}/request/decline", act), body: { reason: value } };
    case "cap":
      return { ...at("POST /api/people/{id}/cap", act), body: { macs: Number(value) } };
    case "m-team-remove":
      return { ...at("POST /api/people/{id}/m-team/remove", act), body: { confirm } };
    case "maintainer-remove":
      return { ...at("POST /api/people/{id}/maintainer/remove", act), body: { confirm } };
    case "block":
      return { ...at("POST /api/people/{id}/block", act), body: { reason: value, confirm } };
    case "forget":
      return { ...at("POST /api/people/{id}/forget", act), body: { confirm } };
    case "end-all":
      return { ...at("POST /api/people/{account}/end-all-access", { account: act.id }), body: { confirm } };
    case "revoke":
      return {
        ...at("POST /api/people/{account}/tokens/{token}/revoke", { account: act.id, token: act.token }),
        body: { confirm },
      };
    case "sign-out":
      return { ...at("POST /api/people/{id}/macs/{signin}/sign-out", act), body: { confirm } };
    case "end-lease":
      return { ...at("POST /api/people/{id}/leases/{mac}/end", act), body: { why: value, confirm } };
    case "end-enrollment":
      return { ...at("POST /api/people/{id}/enrollments/{mac}/end", act), body: { confirm } };
  }
}

// What the stand-in for labd asks before a write it asks twice about: the
// sentences of labd's People.
function asked(viewer: ViewerKind, act: PeopleAct): string | undefined {
  const person = "id" in act ? personOf(viewer, String(act.id)) : undefined;
  const handle = "handle" in act ? act.handle : "";
  switch (act.kind) {
    case "m-team-remove":
      return person?.leaves_team || "Remove from M team";
    case "maintainer-remove":
      return "Remove: stays on the M team";
    case "block":
      return person?.block_sentence || "Block now: this account signs in no more";
    case "forget":
      return person?.forget || `Forget now: @${handle}'s records erased`;
    case "end-all":
      return person?.end_all || `End all access for @${handle}; they can sign in again`;
    case "revoke":
      return `Revoke “${act.name}” of @${handle}: whatever uses it stops now`;
    case "sign-out":
      return `Sign this Mac of @${handle} out: its runs are Community runs from now on`;
    case "end-lease":
      return `End @${handle}'s Lease on ${act.mac}: its job is canceled and its sessions are cut`;
    case "end-enrollment":
      return `End the enrollment of ${act.mac}: it leaves the lab now, and any job on it stops`;
  }
  return undefined;
}

// labd's answer to a write: the request writeOf makes, sent. The stand-in
// answers it by the write's kind.
export async function act(
  viewer: ViewerKind,
  action: PeopleAct,
  value: string,
  confirm: boolean,
  state: FixtureState = fixtureState(),
) {
  const write = writeOf(action, value, confirm);
  const reach = action.kind === "maintainer" || action.kind === "maintainer-remove" ? ["admin" as const] : maintainers;
  return written(
    viewer,
    reach,
    {
      asks: asked(viewer, action),
      confirm: write.body?.confirm === true,
      refusal: { ok: false, status: 409, sentence: refusals[action.kind] },
    },
    state,
  );
}
