// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { act as writeOfPeople, load, type PeopleAct, writeOf } from "@/app/(lab)/people/data";
import type { Reply } from "@/components/ask-twice";
import { type PeopleSend, PeopleView } from "@/components/people/people-view";
import { forPage, viewers } from "@/lib/fixture-labd";
import refusals from "./fixtures/people/refusals.json";
import { byText, press, render, type } from "./dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));

vi.stubEnv("LAB_WEB_FIXTURES", "1");

afterEach(() => {
  document.body.innerHTML = "";
});

const contract = readFileSync(join(import.meta.dirname, "..", "..", "api", "openapi.yaml"), "utf8");

async function shown(viewer: "maintainer" | "admin", open?: string, state?: "" | "empty") {
  const called = await load({ viewer, open, state: state ?? "" });
  if (!called.ok) throw new Error(called.sentence);
  return called.data;
}

const quiet: PeopleSend = async () => ({ ok: true, done: true });

describe("who labd shows People", () => {
  test("Maintainers and Admins see it; below Maintainer it is not found, and signed out goes to sign in", async () => {
    for (const viewer of viewers) {
      const called = await load({ viewer, state: "" });
      const page = () => forPage(called, viewer, "/people");
      if (viewer === "maintainer" || viewer === "admin") expect(page()).toHaveProperty("data");
      else if (viewer === "signed-out") expect(page).toThrow("to /sign-in?back=%2Fpeople");
      else expect(page).toThrow("not found");
    }
  });

  test("when labd does not answer, the page says so", async () => {
    const called = await load({ viewer: "admin", state: "unreachable" });
    expect(forPage(called, "admin", "/people")).toEqual({ sentence: "labd is not answering: try again in a moment." });
  });
});

describe("People as each viewer sees it", () => {
  test("Admin and Maintainer show apart, in the table and in what the viewer is offered", async () => {
    const asMaintainer = await render(<PeopleView view={await shown("maintainer", "1003")} send={quiet} />);
    const m = asMaintainer.container;
    expect(m.textContent).toContain("Only an Admin adds or removes a Maintainer.");
    expect(m.querySelector("#person-1001")?.textContent).toContain("Admin");
    expect(m.querySelector("#person-1002")?.textContent).toContain("Maintainer");
    expect(m.querySelector("#person-1002")?.textContent).toContain("you");
    expect(byText(m, "a", /^Admin\s*1$/)).toBeDefined();
    expect(byText(m, "a", /^Maintainer\s*1$/)).toBeDefined();
    expect(m.textContent).toContain("Only an Admin makes a Maintainer.");
    expect(byText(m, "button", "Make Maintainer")).toBeUndefined();
    asMaintainer.unmount();

    const asAdmin = await render(<PeopleView view={await shown("admin", "1003")} send={quiet} />);
    const a = asAdmin.container;
    expect(a.textContent).toContain("As Admin you also add and remove Maintainers.");
    expect(a.querySelector("#person-1001")?.textContent).toContain("you");
    expect(byText(a, "button", "Make Maintainer")).toBeDefined();
  });

  test("a Maintainer's row is the Admin's to change", async () => {
    const m = (await render(<PeopleView view={await shown("maintainer", "1002")} send={quiet} />)).container;
    expect(m.textContent).toContain("This is you.");
    expect(m.textContent).toContain("Only an Admin removes a Maintainer.");
    expect(m.textContent).toContain("Nobody blocks themselves.");
    expect(m.textContent).toContain("Only an Admin forgets a Maintainer.");
    expect(byText(m, "button", "Remove Maintainer")).toBeUndefined();
    document.body.innerHTML = "";
    const a = (await render(<PeopleView view={await shown("admin", "1002")} send={quiet} />)).container;
    for (const label of ["Remove Maintainer", "Block", "Forget", "End all access", "End Lease", "Revoke"]) {
      expect(byText(a, "button", label), label).toBeDefined();
    }
  });

  test("a chip keeps to one kind, and a Blocked or forgotten row says so", async () => {
    const c = (await render(<PeopleView view={await shown("maintainer", "1007")} kind="blocked" send={quiet} />)).container;
    expect(c.querySelectorAll("tbody > tr[id^=person-]:not([id$=-open])")).toHaveLength(2);
    expect(byText(c, "a", /^Blocked\s*2$/)?.getAttribute("aria-current")).toBe("page");
    expect(c.textContent).toContain("forgotten, kept as Blocked");
    expect(c.textContent).toContain("Blocked 2026-12-01 17:25 UTC by @ada: spam in reports");
    expect(c.textContent).toContain("None works while Blocked, and none comes back.");
    expect(byText(c, "button", "Unblock")).toBeDefined();
  });

  test("with nobody and nothing waiting, it says so", async () => {
    const c = (await render(<PeopleView view={await shown("maintainer", undefined, "empty")} send={quiet} />)).container;
    expect(c.textContent).toContain("No request is waiting.");
    expect(c.textContent).toContain("Nobody of this kind.");
    expect(c.textContent).toContain("Nothing recorded.");
  });
});

// Each button of the page, where it is, with what its field takes, and the
// action it must send.
type Press = {
  open: string;
  viewer: "maintainer" | "admin";
  label: string;
  within: string;
  sends: Partial<PeopleAct>;
  field?: [string, string];
};
const row = (id: string) => `#person-${id}-open`;
const presses: Press[] = [
  { open: "1003", viewer: "admin", label: "Make Maintainer", within: row("1003"), sends: { kind: "maintainer", id: 1003 } },
  { open: "1003", viewer: "admin", label: "Remove from M team", within: row("1003"), sends: { kind: "m-team-remove", id: 1003 } },
  { open: "1002", viewer: "admin", label: "Remove Maintainer", within: row("1002"), sends: { kind: "maintainer-remove", id: 1002 } },
  { open: "1003", viewer: "maintainer", label: "Block", within: row("1003"), sends: { kind: "block", id: 1003 }, field: ["Reason (optional)", "spam"] },
  { open: "1003", viewer: "maintainer", label: "Revoke", within: row("1003"), sends: { kind: "revoke", id: 1003 } },
  { open: "1003", viewer: "maintainer", label: "End all access", within: row("1003"), sends: { kind: "end-all", id: 1003 } },
  { open: "1003", viewer: "maintainer", label: "Sign out", within: row("1003"), sends: { kind: "sign-out", id: 1003 } },
  { open: "1003", viewer: "maintainer", label: "End Lease", within: row("1003"), sends: { kind: "end-lease", id: 1003 }, field: ["Why (optional)", "done"] },
  { open: "1003", viewer: "maintainer", label: "Raise cap", within: row("1003"), sends: { kind: "cap", id: 1003 }, field: ["Cap, in Macs", "3"] },
  { open: "1004", viewer: "maintainer", label: "End enrollment", within: row("1004"), sends: { kind: "end-enrollment", device_id: "enr-air", id: 1004 } },
  { open: "1007", viewer: "maintainer", label: "Unblock", within: row("1007"), sends: { kind: "unblock", id: 1007 } },
  { open: "1003", viewer: "maintainer", label: "Forget", within: row("1003"), sends: { kind: "forget", id: 1003 } },
  { open: "1004", viewer: "maintainer", label: "Mark as M team", within: row("1004"), sends: { kind: "m-team", id: 1004 } },
  { open: "", viewer: "maintainer", label: "Approve", within: "#request-1006", sends: { kind: "approve", id: 1006 } },
  { open: "", viewer: "maintainer", label: "Decline", within: "#request-1006", sends: { kind: "decline", id: 1006 }, field: ["Reason (optional)", "no room"] },
  { open: "", viewer: "maintainer", label: "Forget", within: "#forget-1004", sends: { kind: "forget", id: 1004 } },
  { open: "", viewer: "maintainer", label: "Mark as M team", within: "main", sends: { kind: "mark", as: "m-team" }, field: ["#mark-handle", "adda"] },
  { open: "", viewer: "maintainer", label: "Give an Invite", within: "main", sends: { kind: "mark", as: "invite" }, field: ["#mark-handle", "adda"] },
];

describe("every action asks twice and says labd's refusal in its own words", () => {
  test.each(presses)("$label in $within", async ({ open, viewer, label, within, sends, field }) => {
    const sent: [PeopleAct, boolean, string][] = [];
    const refused = (refusals as Record<string, string>)[sends.kind as string];
    const send: PeopleSend = async (action, confirm, value): Promise<Reply> => {
      sent.push([action, confirm, value]);
      return confirm ? { ok: false, sentence: refused } : { ok: true, confirm: `${label}: are you sure?` };
    };
    const c = (await render(<PeopleView view={await shown(viewer, open || undefined)} send={send} />)).container;
    const region = (within === "main" ? c : c.querySelector(within)) as HTMLElement;
    expect(region, within).not.toBeNull();
    if (field) await type(field[0].startsWith("#") ? region.querySelector(field[0]) : byText(region, "input", field[0]), field[1]);
    await press(byText(region, "button", label));
    expect(sent.filter(([, confirm]) => confirm)).toHaveLength(0);
    const armed = [...c.querySelectorAll("button")].find((b) => b.textContent !== label && document.activeElement === b);
    expect(armed, "the sentence to confirm").toBeDefined();
    if (field && !field[0].startsWith("#")) expect(armed?.textContent?.includes(field[1]) || sent.length > 0).toBe(true);
    await press(armed);
    const [action, confirm, value] = sent.at(-1) ?? [];
    expect(action).toMatchObject(sends);
    expect(confirm).toBe(true);
    if (field) expect(value === field[1] || (action as { handle?: string }).handle === field[1]).toBe(true);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe(refused);
  });

  test("every kind of write has its refusal tested", () => {
    expect(new Set(presses.map((p) => p.sends.kind))).toEqual(new Set(Object.keys(refusals)));
  });

  test("every person listed opens", async () => {
    for (const viewer of ["maintainer", "admin"] as const) {
      for (const p of (await shown(viewer)).people.people ?? []) {
        expect((await shown(viewer, String(p.account_id))).open?.account_id, `${viewer} ${p.account_id}`).toBe(p.account_id);
      }
    }
  });
});

describe("what each write sends labd", () => {
  const all: [PeopleAct, string][] = [
    [{ kind: "mark", as: "invite" }, "bob"],
    ...(["m-team", "m-team-remove", "maintainer", "maintainer-remove", "approve", "decline", "cap", "block", "unblock", "forget", "end-all"] as const).map(
      (kind): [PeopleAct, string] => [{ kind, id: 1003, handle: "grace" }, kind === "cap" ? "3" : "why"],
    ),
    [{ kind: "revoke", id: 1003, handle: "grace", token: 31, name: "laptop" }, ""],
    [{ kind: "sign-out", id: 1003, handle: "grace", signin: 5 }, ""],
    [{ kind: "end-lease", id: 1003, handle: "grace", mac: "m1-pro" }, "done"],
    [{ kind: "end-enrollment", device_id: "enr-air", id: 1004, handle: "bob", mac: "m2-air" }, ""],
  ];

  test.each(all)("%o goes to a route of the contract", (action, value) => {
    const w = writeOf(action, value, true);
    const [method, path] = w.route.split(" ");
    expect(contract).toContain(`\n  ${path}:\n    ${method.toLowerCase()}:`);
    expect(w.target).not.toMatch(/[{}]/);
  });

  test("a field's value and confirm go in the body labd reads", () => {
    for (const confirm of [false, true]) {
      const end = writeOf({ kind: "end-enrollment", id: 1004, handle: "bob", mac: "m2-air", device_id: "enr-air" }, "", confirm);
      expect(end.body).toEqual({ device_id: "enr-air", confirm });
    }
    expect(writeOf({ kind: "block", id: 1003, handle: "grace" }, "spam", false)).toEqual({
      route: "POST /api/people/{id}/block",
      target: "/api/people/1003/block",
      body: { reason: "spam", confirm: false },
    });
    expect(writeOf({ kind: "cap", id: 1004, handle: "bob" }, "3", false).body).toEqual({ macs: 3 });
    expect(writeOf({ kind: "mark", as: "m-team" }, "grace", false).body).toEqual({ handle: "grace", as: "m-team" });
    expect(writeOf({ kind: "end-lease", id: 1003, handle: "grace", mac: "m1-pro" }, "", true)).toMatchObject({
      target: "/api/people/1003/leases/m1-pro/end",
      body: { why: "", confirm: true },
    });
  });

  test("labd asks twice about what takes something away, and refuses a viewer it does not admit", async () => {
    const asked = await writeOfPeople("maintainer", { kind: "block", id: 1003, handle: "grace" }, "", false, "");
    expect(asked).toEqual({ ok: true, data: { confirm: expect.stringMatching(/^Block now: /) } });
    expect(await writeOfPeople("maintainer", { kind: "block", id: 1003, handle: "grace" }, "", true, "")).toEqual({ ok: true, data: { done: true } });
    expect(await writeOfPeople("m-team", { kind: "approve", id: 1006, handle: "alex" }, "", true, "")).toMatchObject({ ok: false, status: 404 });
    expect(await writeOfPeople("maintainer", { kind: "approve", id: 1006, handle: "alex" }, "", false, "refusing")).toEqual({
      ok: false,
      status: 409,
      sentence: refusals.approve,
    });
  });
});
