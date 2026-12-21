// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { BootReply } from "@/app/(lab)/boot/actions";
import { type BootForm, crashSpec, jobWrite, load, specOf, submit } from "@/app/(lab)/boot/data";
import type { Reply } from "@/components/ask-twice";
import { BootView } from "@/components/boot/boot-view";
import { type FixtureState, forPage, type ViewerKind, viewers } from "@/lib/fixture-labd";
import { Offered } from "./fixtures/boot/boot.maintainer.json";
import refusals from "./fixtures/boot/refusals.json";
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
const sha = "a".repeat(64);

async function shown(viewer: ViewerKind, q: { mac?: string; sha?: string; state?: FixtureState } = {}) {
  const called = await load({ viewer, state: "", ...q });
  if (!called.ok) throw new Error(called.sentence);
  return called.data;
}

const form = (f: Partial<BootForm> = {}): BootForm => ({
  mac: "m2-max",
  kernel: "artifact",
  sha,
  source: "",
  cmdline: "",
  tests: [],
  scripts: "",
  scriptsGUI: false,
  timeout: "240",
  ...f,
});

// Boot it and the Crash test as the server actions send them to the stand-in for labd.
function sendAs(viewer: ViewerKind, state: FixtureState = "", sent: unknown[] = []) {
  return {
    boot: async (f: BootForm): Promise<BootReply> => {
      const spec = specOf(f, "ada", Offered);
      if (!spec.ok) return { sentence: spec.sentence };
      sent.push(spec.spec);
      const r = await submit(viewer, spec.spec, state);
      return r.ok ? null : { sentence: r.sentence };
    },
    crash: async (mac: string, confirm: boolean): Promise<Reply> => {
      sent.push({ crash: mac, confirm });
      const r = await submit(viewer, crashSpec(mac, "ada"), state);
      return r.ok ? { ok: true, done: true } : { ok: false, sentence: r.sentence };
    },
  };
}

describe("who labd shows Boot a kernel", () => {
  test("the M team and up; below, not found, and signed out goes to sign in", async () => {
    for (const viewer of viewers) {
      const page = () => load({ viewer, state: "" }).then((c) => forPage(c, viewer, "/boot"));
      if (["m-team", "maintainer", "admin"].includes(viewer)) await expect(page()).resolves.toHaveProperty("data");
      else if (viewer === "signed-out") await expect(page()).rejects.toThrow("to /sign-in?back=%2Fboot");
      else await expect(page()).rejects.toThrow("not found");
    }
  });
});

describe("the Lease rule, said", () => {
  test("a person boots on the Macs they lease; Admin also on a free Mac; with none, each is told why", async () => {
    const team = (await render(<BootView data={await shown("m-team")} {...sendAs("m-team")} />)).container;
    expect(team.textContent).toContain("those you lease");
    expect(team.textContent).toContain("A job runs only on a Mac you hold a Lease on.");
    document.body.innerHTML = "";
    const admin = (await render(<BootView data={await shown("admin")} {...sendAs("admin")} />)).container;
    expect(admin.textContent).toContain("free, or leased by you");
    expect(admin.textContent).toContain("as Admin, also on a free Mac without one");
    document.body.innerHTML = "";
    const none = (await render(<BootView data={await shown("m-team", { state: "empty" })} {...sendAs("m-team")} />)).container;
    expect(none.textContent).toContain("You hold no Lease. Lease a Mac first: a job runs only on a Mac you hold.");
    expect(byText(none, "a", "Macs")?.getAttribute("href")).toBe("/fleet");
    expect(byText(none, "button", "Boot it")).toBeUndefined();
    document.body.innerHTML = "";
    const adminNone = (await render(<BootView data={await shown("admin", { state: "empty" })} {...sendAs("admin")} />)).container;
    expect(adminNone.textContent).toContain("No Mac takes a job now.");
  });

  test("booting without the Lease is refused in labd's words, shown above the button", async () => {
    const c = (await render(<BootView data={await shown("maintainer", { sha })} {...sendAs("maintainer", "refusing")} />)).container;
    await press(byText(c, "button", "Boot it"));
    expect((await soon(() => c.querySelector("[role=alert]")))?.textContent).toBe(refusals.submit);
  });

  test("a Mac the viewer may not boot on now is not offered, and the page says why", async () => {
    const d = await shown("maintainer", { mac: "m1-pro" });
    expect(d.Unchosen).toBe(true);
    const c = (await render(<BootView data={d} {...sendAs("maintainer")} />)).container;
    expect(c.textContent).toContain("m1-pro is leased by someone else");
  });
});

describe("the form", () => {
  test("only the M team builds from GitHub once it opens, and only Maintainers crash a Mac", async () => {
    const team = (await render(<BootView data={await shown("m-team")} {...sendAs("m-team")} />)).container;
    expect(team.textContent).toContain("Build from GitHub: M team builds are not open yet");
    expect(byText(team, "button", "Crash test")).toBeUndefined();
    expect(team.textContent).toContain("lab upload FILE --for MAC");
    document.body.innerHTML = "";
    const m = (await render(<BootView data={await shown("maintainer")} {...sendAs("maintainer")} />)).container;
    expect(byText(m, "input", "GitHub address")).toBeDefined();
    expect(byText(m, "button", "Crash test")).toBeDefined();
  });

  test("a build's page fills in its artifact, and Boot it queues the job labd's page would", async () => {
    const sent: unknown[] = [];
    const c = (await render(<BootView data={await shown("maintainer", { mac: "m2-max", sha })} {...sendAs("maintainer", "", sent)} />)).container;
    expect((byText(c, "input", "sha256 of an uploaded artifact") as HTMLInputElement).value).toBe(sha);
    await press(byText(c, "input", /gui-smoke/) ?? c.querySelector('input[type=checkbox]:not([disabled])'));
    await type(byText(c, "textarea", "Your own scripts"), `probe ${"b".repeat(64)}`);
    await press(byText(c, "button", "Boot it"));
    expect(sent).toEqual([
      {
        device: "m2-max",
        holder: "ada",
        kernel: sha,
        tests: [
          { name: "gui-smoke", builtin: "gui-smoke", gui: true },
          { name: "probe", script: "b".repeat(64) },
        ],
        boot_timeout_sec: 240,
      },
    ]);
  });

  test("what is wrong with the form is said in labd's page's words", async () => {
    const c = (await render(<BootView data={await shown("maintainer")} {...sendAs("maintainer")} />)).container;
    await press(byText(c, "button", "Boot it"));
    expect(c.querySelector("[role=alert]")?.textContent).toBe(
      "A kernel artifact is named by its sha256, 64 characters: `lab upload FILE` prints it.",
    );
    expect(specOf(form({ mac: "" }), "ada")).toEqual({ ok: false, sentence: "Choose a Mac." });
    expect(specOf(form({ kernel: "source" }), "ada")).toMatchObject({ ok: false, sentence: /^Paste the GitHub address/ });
    expect(specOf(form({ kernel: "" }), "ada")).toMatchObject({ ok: false, sentence: "Say which kernel to boot." });
    expect(specOf(form({ scripts: "one" }), "ada")).toMatchObject({ ok: false, sentence: /^Each of your own scripts/ });
    for (const timeout of ["59", "1801", "4m"]) {
      expect(specOf(form({ timeout }), "ada")).toMatchObject({ ok: false, sentence: "The boot timeout is a number of seconds from 60 to 1800." });
    }
    expect(specOf(form({ kernel: "current", cmdline: "quiet", timeout: "" }), "ada")).toEqual({
      ok: true,
      spec: { device: "m2-max", holder: "ada", cmdline: "quiet" },
    });
  });

  test("the Crash test asks twice in its sentence before anything is sent; labd's refusal is shown", async () => {
    const sent: unknown[] = [];
    const data = await shown("maintainer");
    const c = (await render(<BootView data={data} {...sendAs("maintainer", "refusing", sent)} />)).container;
    await press(byText(c, "button", "Crash test"));
    expect(sent).toEqual([]);
    await press(byText(c, "button", data.CrashSentence.replace("Crash test:", "Crash test on m2-max:")));
    expect(sent).toEqual([{ crash: "m2-max", confirm: true }]);
    expect((await soon(() => c.querySelector("[role=alert]")))?.textContent).toBe(refusals.crash);
  });

  test("choosing another Mac drops a Crash test asked for the first; the next asks for the new one", async () => {
    const sent: unknown[] = [];
    const data = await shown("admin");
    const c = (await render(<BootView data={data} {...sendAs("admin", "", sent)} />)).container;
    await press(byText(c, "button", "Crash test"));
    expect(byText(c, "button", /^Crash test on m4-max:/)).toBeDefined();
    const select = c.querySelector("select") as HTMLSelectElement;
    await act(async () => {
      select.value = "m3-max";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(c.textContent).not.toContain("Nothing has changed yet.");
    await press(byText(c, "button", "Crash test"));
    await press(byText(c, "button", /^Crash test on m3-max:/));
    expect(sent).toEqual([{ crash: "m3-max", confirm: true }]);
  });

  test("a Crash test asked for a Mac the page, read again, offers no more is dropped", async () => {
    const sent: unknown[] = [];
    const data = await shown("admin");
    const send = sendAs("admin", "", sent);
    const shownPage = await render(<BootView data={data} {...send} />);
    await press(byText(shownPage.container, "button", "Crash test"));
    await shownPage.rerender(<BootView data={{ ...data, Macs: (data.Macs ?? []).filter((m) => m.Name !== "m4-max") }} {...send} />);
    expect(shownPage.container.textContent).not.toContain("Nothing has changed yet.");
    expect(byText(shownPage.container, "button", /^Crash test on m4-max:/)).toBeUndefined();
    expect(sent).toEqual([]);
  });

  test("a Mac asked for that is not offered leaves the guide naming none", async () => {
    expect((await shown("maintainer", { mac: "m1-pro" })).GuideMac).toBe("MAC");
    expect((await shown("maintainer", { mac: "m2-max" })).GuideMac).toBe("m2-max");
  });

  test("a job goes to labd's jobs route", () => {
    expect(contract).toContain("\n  /api/jobs:\n");
    expect(jobWrite(crashSpec("m2-max", "ada"))).toEqual({
      route: "POST /api/jobs",
      target: "/api/jobs",
      body: { device: "m2-max", holder: "ada", crash: "panic" },
    });
  });
});

test("Boot shows the offered Macs, kernel choices, tests, script settings and agent commands", async () => {
  for (const viewer of ["m-team", "maintainer", "admin"] as const) {
    const data = { ...await shown(viewer), SHA: sha, Source: "main", Cmdline: "debug", Scripts: "check " + sha, ScriptsGUI: true };
    const root = (await render(<BootView data={data} {...sendAs(viewer)} />)).container;
    const value = (label: string) => root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)?.value;
    for (const m of data.Macs ?? []) {
      const option = root.querySelector<HTMLOptionElement>(`option[value="${m.Name}"]`);
      expect(option?.textContent).toBe(m.Name + " · " + m.About);
      expect(option?.selected).toBe(m.Chosen);
    }
    expect([...root.querySelectorAll<HTMLInputElement>('[name="kernel"]')].map(el => el.value))
      .toEqual(data.MaySource ? ["artifact", "current", "source"] : ["artifact", "current"]);
    expect(value("sha256 of an uploaded artifact")).toBe(sha);
    if (data.MaySource) expect(value("GitHub address")).toBe(data.Source);
    else expect(root.textContent).toContain(data.BuildsClosed);
    expect(value("Extra kernel arguments")).toBe(data.Cmdline);
    expect(value("Your own scripts")).toBe(data.Scripts);
    expect(value("Boot timeout in seconds")).toBe(data.Timeout);
    const checks = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(checks.map(el => el.checked)).toEqual([true, ...data.Offered!.map(t => t.Checked), true]);
    expect(checks[0].disabled).toBe(true);
    data.Offered?.forEach((t, i) => expect(checks[i + 1].closest("label")?.textContent).toContain(t.Name + " " + t.About));
    for (const text of ["boot-health", "lab upload FILE" + (data.Maintainer ? "" : " --for MAC"), "$MACLAB_OUT",
      "lab pack --build ~/aurora-build/…/build/base", `lab run ${data.GuideMac} --kernel kernel-7.2.0-lab1.tar.zst --gui-test gui-smoke`, "lab mcp"])
      expect(root.textContent).toContain(text);
    expect(!!byText(root, "button", "Crash test")).toBe(data.MayCrash);
  }
});
