// What People is made of, from labd: who the viewer is (GET /api/me), everyone
// the lab knows (GET /api/people) and the person opened (GET /api/people/{id}),
// and the writes of the page. labd is played from web/test/fixtures/people/
// until the labd client (ticket 143) asks the real one.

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
  written,
} from "@/lib/fixture-labd";
import type { MeAnswer, PeopleShown, PersonOpened } from "@/lib/shapes";

export type PeopleView = { me: MeAnswer; people: PeopleShown; open: PersonOpened | null };

// Who labd answers People: the routes' x-lab-viewers.
const maintainers: readonly ViewerKind[] = ["maintainer", "admin"];

// The person opened, as labd shows them to an Admin where that differs.
async function personOf(viewer: ViewerKind, id: string): Promise<PersonOpened | undefined> {
  if (!/^\d+$/.test(id)) return undefined;
  return (viewer === "admin" ? await fixture<PersonOpened>("people", `person-${id}.admin`) : undefined) ?? fixture<PersonOpened>("people", `person-${id}`);
}

export async function load({
  viewer = fixtureViewer(),
  open,
  state = fixtureState(),
}: { viewer?: ViewerKind; open?: string; state?: FixtureState } = {}): Promise<Called<PeopleView>> {
  const list = await answer<PeopleShown>(
    viewer,
    maintainers,
    () => held<PeopleShown>("people", state === "empty" ? "people.empty" : viewer === "admin" ? "people.admin" : "people"),
    state,
  );
  if (!list.ok) return list;
  // A person labd does not know opens nothing, as on labd's own page.
  let one: PersonOpened | null = null;
  if (open && state !== "empty") {
    const found = await answer(viewer, maintainers, () => personOf(viewer, open), state);
    one = found.ok ? (found.data ?? null) : null;
  }
  return { ok: true, data: { me: await me(viewer), people: list.data, open: one } };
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
  | { kind: "end-lease"; id: number; handle: string; mac: string }
  | { kind: "end-enrollment"; device_id: string; id: number; handle: string; mac: string };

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
      return { ...at("POST /api/people/{id}/enrollments/{mac}/end", act), body: { device_id: act.device_id, confirm } };
  }
}

// What the stand-in for labd asks before a write it asks twice about: the
// sentences of labd's People.
async function asked(viewer: ViewerKind, act: PeopleAct): Promise<string | undefined> {
  const person = "id" in act ? await personOf(viewer, String(act.id)) : undefined;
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
  const refusals = await fixture<Record<PeopleAct["kind"], string>>("people", "refusals");
  return written(
    viewer,
    reach,
    {
      asks: await asked(viewer, action),
      confirm: write.body?.confirm === true,
      refusal: { ok: false, status: 409, sentence: refusals?.[action.kind] ?? "" },
    },
    state,
  );
}
