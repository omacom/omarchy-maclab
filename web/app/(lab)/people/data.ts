import { targetOf, type callLabd } from "@/lib/labd/client";
import type { Route } from "@/lib/labd/contract";
import { fixturesOn } from "@/lib/fixtures";
import { read, post } from "@/lib/people/labd";
import {
  forPage,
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

export async function showPeople(back: string, open?: string): Promise<{ data: PeopleView } | { sentence: string }> {
  if (fixturesOn()) {
    const viewer = fixtureViewer();
    return forPage(await load({ viewer, open }), viewer, back);
  }
  const list = await read(back, "GET /api/people", {});
  if ("failed" in list) return { sentence: list.failed };
  const self = await read(back, "GET /api/me", {});
  if ("failed" in self) return { sentence: self.failed };
  const person = open ? await read(back, "GET /api/people/{id}", { params: { id: open } }) : null;
  if (person && "failed" in person) return { sentence: person.failed };
  return { data: { people: list.data, me: self.data, open: person?.data ?? null } };
}

// Who labd answers People: the routes' x-lab-viewers.
const maintainers: readonly ViewerKind[] = ["maintainer", "admin"];

// The person opened, as labd shows them to an Admin where that differs.
async function personOf(viewer: ViewerKind, id: string): Promise<PersonOpened | undefined> {
  if (!/^\d+$/.test(id)) return undefined;
  return (
    (viewer === "admin" ? await fixture<PersonOpened>("people", `person-${id}.admin`) : undefined) ??
    fixture<PersonOpened>("people", `person-${id}`)
  );
}

export async function load({
  viewer = fixtureViewer(),
  open,
  state = fixtureState(),
}: { viewer?: ViewerKind; open?: string; state?: FixtureState } = {}): Promise<Called<PeopleView>> {
  const list = await answer<PeopleShown>(
    viewer,
    maintainers,
    () =>
      held<PeopleShown>("people", state === "empty" ? "people.empty" : viewer === "admin" ? "people.admin" : "people"),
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
  const request = requestOf(act, value, confirm);
  return request.write;
}

function requestOf(act: PeopleAct, value: string, confirm: boolean) {
  function at<R extends Extract<Route, `POST /api/people/${string}`>>(
    route: R,
    takes: Parameters<typeof callLabd<R>>[2],
  ) {
    return {
      write: { route, target: targetOf(route, takes.params), ...(takes.body && { body: takes.body }) },
      send: () => post("/people", route, takes),
    };
  }
  const params = { id: "id" in act ? String(act.id) : "" };
  const body = { confirm };
  switch (act.kind) {
    case "mark":
      return at("POST /api/people/mark", { body: { handle: value, as: act.as } });
    case "m-team":
      return at("POST /api/people/{id}/m-team", { params });
    case "maintainer":
      return at("POST /api/people/{id}/maintainer", { params });
    case "approve":
      return at("POST /api/people/{id}/request/approve", { params });
    case "unblock":
      return at("POST /api/people/{id}/unblock", { params });
    case "decline":
      return at("POST /api/people/{id}/request/decline", { params, body: { reason: value } });
    case "cap":
      return at("POST /api/people/{id}/cap", { params, body: { macs: Number(value) } });
    case "m-team-remove":
      return at("POST /api/people/{id}/m-team/remove", { params, body });
    case "maintainer-remove":
      return at("POST /api/people/{id}/maintainer/remove", { params, body });
    case "block":
      return at("POST /api/people/{id}/block", { params, body: { reason: value, confirm } });
    case "forget":
      return at("POST /api/people/{id}/forget", { params, body });
    case "end-all":
      return at("POST /api/people/{account}/end-all-access", { params: { account: params.id }, body });
    case "revoke":
      return at("POST /api/people/{account}/tokens/{token}/revoke", {
        params: { account: params.id, token: String(act.token) },
        body,
      });
    case "sign-out":
      return at("POST /api/people/{id}/macs/{signin}/sign-out", {
        params: { ...params, signin: String(act.signin) },
        body,
      });
    case "end-lease":
      return at("POST /api/people/{id}/leases/{mac}/end", {
        params: { ...params, mac: act.mac },
        body: { why: value, confirm },
      });
    case "end-enrollment":
      return at("POST /api/people/{id}/enrollments/{mac}/end", {
        params: { ...params, mac: act.mac },
        body: { device_id: act.device_id, confirm },
      });
  }
}

export async function sendPeople(act: PeopleAct, value: string, confirm: boolean) {
  return requestOf(act, value, confirm).send();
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
