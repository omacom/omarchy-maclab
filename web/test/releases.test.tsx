// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { load, promote, promoteWrite, type Verdict, verdict, verdictWrite } from "@/app/(lab)/releases/data";
import type { Reply } from "@/components/ask-twice";
import { type ReleasesSend, ReleasesView } from "@/components/releases/releases-view";
import { type FixtureState, forPage, replyOf, type ViewerKind, viewers } from "@/lib/fixture-labd";
import refusals from "./fixtures/releases/refusals.json";
import { byText, press, render, soon, type } from "./dom";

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

async function shown(viewer: ViewerKind, open?: string, state: FixtureState = "") {
  const called = await load({ viewer, open, state });
  if (!called.ok) throw new Error(called.sentence);
  return called.data;
}

// The page's writes, sent to the stand-in for labd as the server actions send them.
function sendAs(viewer: ViewerKind, state: FixtureState = "", sent: unknown[] = []): ReleasesSend {
  return {
    verdict: async (release: string, s: Verdict, confirm: boolean, note: string): Promise<Reply> => {
      sent.push(verdictWrite(release, s, note, confirm).body);
      const r = await verdict(viewer, release, s, note, confirm, state);
      return replyOf(r.ok ? r : { ok: false, sentence: r.sentence });
    },
    promote: async (release: string, mac: string, job: string, confirm: boolean): Promise<Reply> => {
      expect(job).toBeTruthy();
      const r = await promote(viewer, release, mac, confirm, state);
      sent.push({ release, mac, confirm });
      return replyOf(r.ok ? r : { ok: false, sentence: r.sentence });
    },
  };
}

describe("who labd shows Releases", () => {
  test("the M team and up see it; below, not found, and signed out goes to sign in", async () => {
    for (const viewer of viewers) {
      const page = () => load({ viewer, state: "" }).then((c) => forPage(c, viewer, "/releases"));
      if (["m-team", "maintainer", "admin"].includes(viewer)) await expect(page()).resolves.toHaveProperty("data");
      else if (viewer === "signed-out") await expect(page()).rejects.toThrow("to /sign-in?back=%2Freleases");
      else await expect(page()).rejects.toThrow("not found");
    }
  });

  test("labd not answering is said; no Release yet is said", async () => {
    expect(forPage(await load({ viewer: "admin", state: "unreachable" }), "admin", "/releases")).toEqual({
      sentence: "labd is not answering: try again in a moment.",
    });
    const c = (await render(<ReleasesView data={await shown("admin", undefined, "empty")} send={sendAs("admin")} />)).container;
    expect(c.textContent).toContain("No Release yet");
  });
});

describe("Releases as each viewer sees it", () => {
  test("every Release in its row; one opened in place with its Macs and verdict history", async () => {
    const c = (await render(<ReleasesView data={await shown("maintainer", "2026.12.1")} send={sendAs("maintainer")} />)).container;
    expect(c.querySelectorAll("tbody > tr[id^=release-]:not([id*=-mac-])")).toHaveLength(3);
    expect(c.querySelector("#release-2026\\.12\\.1 a")?.getAttribute("aria-expanded")).toBe("true");
    expect(c.textContent).toContain("7.2.0-aurora1");
    expect(c.querySelector("#release-2026\\.12\\.1-mac-m1-pro")?.textContent).toContain("promoted by @ada");
    expect(c.querySelector("#release-2026\\.12\\.1-mac-m2-air")?.textContent).toContain("a Volunteer's Mac is never promoted");
    expect(c.textContent).toContain("Admin alone may also promote a free Mac without one.");
  });

  test("the first verdict is the M team's to record; changing or revoking one is a Maintainer's", async () => {
    const first = (await render(<ReleasesView data={await shown("m-team", "2026.12.0-rc2")} send={sendAs("m-team")} />)).container;
    expect(byText(first, "button", "Record qualified")).toBeDefined();
    document.body.innerHTML = "";
    const team = (await render(<ReleasesView data={await shown("m-team", "2026.12.1")} send={sendAs("m-team")} />)).container;
    expect(byText(team, "button", "Revoke")).toBeUndefined();
    expect(byText(team, "button", "Change to not qualified")).toBeUndefined();
    expect(team.textContent).toContain("Only a Maintainer changes or revokes it.");
    expect(byText(team, "button", "Promote")).toBeUndefined();
    document.body.innerHTML = "";
    const m = (await render(<ReleasesView data={await shown("maintainer", "2026.12.1")} send={sendAs("maintainer")} />)).container;
    expect(byText(m, "button", "Revoke")).toBeDefined();
    expect(byText(m, "button", "Change to not qualified")).toBeDefined();
  });

  test("Promote shows where labd offers it: on the Mac the Maintainer leases, on a free Mac for Admin", async () => {
    const m = (await render(<ReleasesView data={await shown("maintainer", "2026.12.1")} send={sendAs("maintainer")} />)).container;
    expect(byText(m.querySelector("#release-2026\\.12\\.1-mac-m2-max") as Element, "button", "Promote")).toBeDefined();
    expect(byText(m.querySelector("#release-2026\\.12\\.1-mac-m4-max") as Element, "button", "Promote")).toBeUndefined();
    document.body.innerHTML = "";
    const a = (await render(<ReleasesView data={await shown("admin", "2026.12.1")} send={sendAs("admin")} />)).container;
    expect(byText(a.querySelector("#release-2026\\.12\\.1-mac-m4-max") as Element, "button", "Promote")).toBeDefined();
  });
});

describe("each write asks twice and shows labd's refusal", () => {
  test("a verdict: labd states it with the note, then records it", async () => {
    const sent: unknown[] = [];
    const c = (await render(<ReleasesView data={await shown("m-team", "2026.12.0-rc2")} send={sendAs("m-team", "", sent)} />)).container;
    await type(byText(c, "input", "Note (required)"), "Suspend fails on M1 Pro");
    await press(byText(c, "button", "Record not qualified"));
    expect(sent).toEqual([{ state: "not_qualified", note: "Suspend fails on M1 Pro", confirm: false }]);
    await press(await soon(() => byText(c, "button", 'Record "not qualified" for Release 2026.12.0-rc2 as @grace, with the note "Suspend fails on M1 Pro"?')));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ confirm: true });
    await soon(() => (c.textContent?.includes("Done.") ? true : undefined));
  });

  test("a verdict labd refuses shows its sentence", async () => {
    const c = (await render(<ReleasesView data={await shown("maintainer", "2026.12.1")} send={sendAs("maintainer", "refusing")} />)).container;
    await type(byText(c, "input", "Note (required)"), "why");
    await press(byText(c, "button", "Revoke"));
    expect((await soon(() => c.querySelector("[role=alert]")))?.textContent).toBe(refusals.verdict);
  });

  test("a Promotion: labd names the Mac's passed run, then promotes", async () => {
    const sent: unknown[] = [];
    const c = (await render(<ReleasesView data={await shown("maintainer", "2026.12.1")} send={sendAs("maintainer", "", sent)} />)).container;
    await press(byText(c, "button", "Promote"));
    const sentence = await soon(() => byText(c, "button", /^Promote m2-max from Release 2026\.12\.1 as @ada\? Its Installed run j1217-1130 passed/));
    await press(sentence);
    await soon(() => (sent.length === 2 ? true : undefined));
    expect(sent).toEqual([
      { release: "2026.12.1", mac: "m2-max", confirm: false },
      { release: "2026.12.1", mac: "m2-max", confirm: true },
    ]);
  });

  test("a Promotion without the Lease is refused in labd's words, which say so", async () => {
    const c = (await render(<ReleasesView data={await shown("maintainer", "2026.12.1")} send={sendAs("maintainer", "refusing")} />)).container;
    await press(byText(c, "button", "Promote"));
    expect((await soon(() => c.querySelector("[role=alert]")))?.textContent).toBe(refusals.promote);
    expect(refusals.promote).toContain("needs their own Lease on m2-max");
  });

  test("Promotion keeps the Lease rule: under the person's own Lease; Admin also on a free Mac; under another's, nobody", async () => {
    const asks = async (viewer: ViewerKind, mac: string) => promote(viewer, "2026.12.1", mac, false, "");
    expect(await asks("maintainer", "m2-max")).toMatchObject({ ok: true });
    expect(await asks("maintainer", "m4-max")).toEqual({
      ok: false,
      status: 403,
      sentence: "@ada needs their own Lease on m4-max for a Promotion: `lab lease m4-max`",
    });
    expect(await asks("admin", "m4-max")).toMatchObject({ ok: true });
    expect(await asks("admin", "m2-max")).toMatchObject({ ok: false, status: 409, sentence: /^m2-max is leased by @ada until 14:00:00;/ });
    expect(await asks("maintainer", "m1-pro")).toMatchObject({
      ok: false,
      status: 409,
      sentence: "m1-pro is leased by @grace until 12:30:00; its holder does that, or a Maintainer ends the Lease first (`lab release m1-pro --force`)",
    });
  });

  test("the M team records the first verdict only; changing, revoking and recording again are a Maintainer's", async () => {
    const asks = (viewer: ViewerKind, release: string, s: Verdict) => verdict(viewer, release, s, "why", false, "");
    expect(await asks("m-team", "2026.12.0-rc2", "not_qualified")).toMatchObject({ ok: true });
    expect(await asks("m-team", "2026.12.0-rc2", "qualified")).toMatchObject({ ok: false, status: 409, sentence: /no passed Installed run/ });
    expect(await asks("m-team", "2026.12.1", "not_qualified")).toEqual({
      ok: false,
      status: 403,
      sentence: "Release 2026.12.1 already has a verdict (qualified, by @grace): only a Maintainer changes it, revokes it or records one again",
    });
    expect(await asks("m-team", "2026.12.1", "revoked")).toMatchObject({ ok: false, sentence: "only a Maintainer revokes a verdict" });
    expect(await asks("m-team", "2026.11.3", "qualified")).toMatchObject({ ok: false, status: 403, sentence: /records one again$/ });
    expect(await asks("maintainer", "2026.12.1", "revoked")).toMatchObject({ ok: true });
    expect(await asks("maintainer", "2026.11.3", "revoked")).toMatchObject({ ok: false, sentence: "Release 2026.11.3's verdict is already revoked" });
    expect(await asks("maintainer", "2026.12.0-rc2", "revoked")).toMatchObject({ ok: false, sentence: "Release 2026.12.0-rc2 has no verdict to revoke" });
  });

  test("the writes go to labd's routes, the Promotion with the Mac's passed Installed run", async () => {
    expect(contract).toContain("\n  /api/installed/{release}/verdict:\n    post:");
    expect(contract).toContain("\n  /api/installed/{release}/promote:\n    post:");
    expect(promoteWrite("2026.12.1", "m2-max", "j1217-1130", false).body).toEqual({ device: "m2-max", job: "j1217-1130", confirm: false });
    expect(verdictWrite("r", "revoked", "n", true).target).toBe("/api/installed/r/verdict");
    expect(await promote("maintainer", "2026.12.0-rc2", "m1-pro", false, "")).toMatchObject({ ok: false, status: 409 });
    expect(await promote("m-team", "2026.12.1", "m2-max", false, "")).toMatchObject({ ok: false, status: 404 });
    expect(await verdict("m-team", "r", "qualified", " ", false, "")).toMatchObject({ ok: false, status: 422 });
  });
});

test.each([
  ["maintainer", "2026.12.1"], ["maintainer", "2026.12.0-rc2"], ["m-team", "2026.11.3"],
] as const)("the manifest, Installed runs, Promotion and verdicts for %s on %s", async (viewer, open) => {
  const data = await shown(viewer, open);
  const root = (await render(<ReleasesView data={data} send={sendAs(viewer)} />)).container;
  expect(data.Rows?.find(row => row.Name === open)?.Open).toBeTruthy();
  expect([...root.querySelectorAll("thead th")].map(th => th.textContent)).toEqual([
    "Release", "Frozen", "Verdict", "Coverage", "Promoted", "Candidate set",
    ...open === "2026.11.3" ? [] : ["Mac", "Configuration", "Latest Installed run", "Runs", "Promoted"],
  ]);
  for (const r of data.Rows ?? []) {
    const row = root.querySelector(`[id="release-${r.Name}"]`)!;
    expect(row.querySelector("a")?.getAttribute("href")).toBe(r.Path);
    const cells = [...row.querySelectorAll("td")].map(td => td.textContent);
    expect(cells.slice(1)).toEqual([(r.FrozenBy ? "@" + r.FrozenBy : "not known") + r.FrozenAt,
      r.State.Words + r.StateDay, r.Coverage, r.Promoted, r.Sets?.map(s => s.Name).join(", ") || "–"]);
    for (const set of r.Sets ?? []) expect(row.querySelector(`a[href="${set.Path}"]`)?.textContent).toBe(set.Name);
    const o = r.Open;
    if (!o) continue;
    const detail = row.nextElementSibling!;
    if (!o.Macs?.length) expect(detail.textContent).toContain("Its manifest names no Mac.");
    if (!o.Packages?.length) expect(detail.textContent).toContain("No package.");
    if (!o.History?.length) expect(detail.textContent).toContain("No verdict yet.");
    for (const fact of [o.Kernel || "not named", o.Coverage, o.Told, ...o.Warnings ?? [], ...o.ApprovedBy?.map(h => "@" + h) ?? [],
      ...o.Packages?.map(p => p.name + " " + p.version) ?? [],
      ...o.History?.map(v => `${v.State.Words} @${v.By} ${v.When} ${v.Note}`) ?? []])
      if (fact) expect(detail.textContent).toContain(fact);
    for (const m of o.Macs ?? []) {
      const mac = detail.querySelector(`[id="${m.ID}"]`)!;
      expect([...mac.querySelectorAll("td")].slice(0, 4).map(td => td.textContent)).toEqual([
        m.Mac, m.Configuration, m.Run ? m.Run + " " + m.RunWords : "none", String(m.Runs),
      ]);
      if (m.Run) {
        expect(mac.querySelector("a")?.getAttribute("href")).toBe(m.RunPath);
        expect(mac.querySelector("[title]")?.getAttribute("title")).toBe(m.RunOutcome);
      }
      for (const word of [m.Promoted || "not promoted", m.Mark, m.Never]) if (word) expect(mac.textContent).toContain(word);
    }
  }
});
