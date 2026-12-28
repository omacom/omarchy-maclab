// @vitest-environment jsdom
import { act } from "react";
import { CommandRegistry, useActions } from "@/components/shell/commands";
import { people, seed } from "../fleet-seed";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import Fleet from "@/app/(lab)/fleet/page";
import Mac from "@/app/(lab)/macs/[name]/page";
import Jobs from "@/app/(lab)/jobs/page";
import Job from "@/app/(lab)/jobs/[id]/page";
import {
  takeLease,
  endLease,
  queueJob,
  undoJob,
  hardReset,
  provingReset,
  markCounted,
  changeWindow,
  markHandle,
} from "@/app/(lab)/fleet/actions";
import { cancelJob, retryJob, undoRetry } from "@/app/(lab)/jobs/[id]/actions";
import { forgetKey } from "@/lib/labd/pass";
import { signIn } from "@/lib/labd/sessions";
import type { Viewer } from "@/lib/labd/viewer";
import { type Labd, startLabd } from "../labd";
import { axeViolations, render, click, byText } from "./render";

function Commands() {
  return <nav>{useActions().map(a => <button key={a.label} onClick={a.run}>{a.label}</button>)}</nav>;
}

async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await act(async () => new Promise((r) => setTimeout(r, 10)));
}
let labd: Labd;
let viewer: Viewer = { signedIn: false };
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", async () => ({
  ...(await import("./mocks")).navigation,
  redirect: (to: string) => {
    throw Error(to);
  },
}));
vi.mock("next/link", async () => ({ default: (await import("./mocks")).Link }));
vi.mock("@/lib/labd/viewer", async (original) => ({
  ...(await original<typeof import("@/lib/labd/viewer")>()),
  currentViewer: async () => viewer,
}));

beforeAll(async () => {
  vi.stubEnv("LAB_WEB_FIXTURES", "");
  vi.stubEnv("LAB_WEB_SIGN_IN", "on");
  labd = await startLabd(seed);
  vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
  vi.stubEnv("LAB_WEB_PASS_KEY", labd.keyFile);
  forgetKey();
}, 180000);
afterAll(async () => {
  await labd?.stop();
  forgetKey();
  vi.unstubAllEnvs();
});
async function as(account: number) {
  viewer = { signedIn: false };
  if (!account) return;
  const r = await signIn(account, people[account], async () => ({
    signedIn: true as const,
    account,
    session: "test-" + account,
    sessionBegan: new Date(),
  }));
  if (!r.ok) throw Error("sign-in failed");
  viewer = r.session;
}
const props = { searchParams: Promise.resolve({}), params: Promise.resolve({ name: "vol-air", id: "j-test" }) };
test.each([1, 2, 3, 4, 5, 0])(
  "Fleet and Jobs through the web socket, viewer %i",
  async (account) => {
    await as(account);
    for (const page of [Fleet, Mac, Jobs, Job]) {
      const result = page(props);
      if (!account) {
        await expect(result).rejects.toThrow("/sign-in");
        continue;
      }
      if (account === 5 || (account === 4 && page === Jobs)) {
        await expect(result).rejects.toThrow("not found");
        continue;
      }
      const el = await render(await result);
      expect(el.textContent).toContain("vol-air");
      if (page === Fleet) expect(el.querySelectorAll("#mac-vol-air")).toHaveLength(1);
      if (account === 4) expect(el.textContent).not.toContain("m1-pro");
      if (page === Job) {
        expect(el.textContent).toContain("<script>bad()</script>");
        expect(el.querySelector("script")).toBeNull();
      }
      expect(await axeViolations(el)).toEqual([]);
      el.remove();
    }
  },
  30000,
);

test("Globe uses team Fleet, with a separate sharing control for the Volunteer", async () => {
  const { shareOnGlobe } = await import("@/app/(lab)/fleet/place");
  const map = { ...props, searchParams: Promise.resolve({ view: "globe" }) };
  const sharing = { device_id: "vol-air", city: "1850147", avatar: false };
  await as(4);
  expect(await shareOnGlobe("vol-air", sharing)).toMatchObject({ done: true });
  try {
    const own = await render(await Fleet(map));
    expect(own.querySelector(".fleet-globe")).toBeNull();
    expect(own.textContent).not.toContain("m1-pro");
    own.remove();
    await as(1);
    expect(await shareOnGlobe("vol-air", sharing)).toHaveProperty("refused");
    const el = await render(await Fleet(map));
    expect(el.querySelector(".identity")?.textContent).toContain("Tokyo, Japan");
    expect(el.querySelector(".identity")?.textContent).toContain("@linus");
    expect(el.querySelector(".machines a")?.getAttribute("href")).toBe("/macs/vol-air");
    expect(el.querySelector(".map-note")?.textContent).toContain("3D view unavailable");
    const nav = el.querySelector('nav[aria-label="Fleet view"]')!;
    expect(nav.querySelector("[aria-current]")?.textContent).toBe("3D");
    expect(byText(nav, "a", "2D")?.getAttribute("href")).toBe("/fleet?view=map");
    expect(await axeViolations(el)).toEqual([]);
    el.remove();
  } finally {
    await as(4);
    expect(await shareOnGlobe("vol-air", { ...sharing, city: "" })).toMatchObject({ done: true });
  }
});

test("the flat Fleet view keeps the map selection and the same team access", async () => {
  const request = { ...props, searchParams: Promise.resolve({ view: "map" }) };
  await as(4);
  const own = await render(await Fleet(request));
  expect(own.querySelector(".fleet-globe")).toBeNull();
  expect(own.textContent).not.toContain("m1-pro");
  own.remove();
  await as(1);
  const el = await render(await Fleet(request));
  expect(el.querySelector('nav[aria-label="Fleet view"] [aria-current]')?.textContent).toBe("2D");
  expect(el.querySelector('input[name="view"]')?.getAttribute("value")).toBe("map");
  expect(el.querySelector(".space")?.getAttribute("aria-label")).toBe("Fleet map");
  el.remove();
});

test("a team member can place their own pin without hosting a Mac", async () => {
  const { shareMyPin } = await import("@/app/(lab)/fleet/place");
  const pin = { city: "4736286", avatar: false };
  await as(4);
  expect(await shareMyPin(pin)).toHaveProperty("refused");
  await as(3);
  expect(await shareMyPin(pin)).toMatchObject({ done: true });
  try {
    await as(1);
    const el = await render(await Fleet({ ...props, searchParams: Promise.resolve({ view: "globe" }) }));
    const profile = el.querySelector(".identity")?.textContent;
    expect(profile).toContain("@grace");
    expect(profile).toContain("Texas, United States");
    expect(profile).toContain("0 hosted");
    expect(el.querySelector(".machines a")).toBeNull();
    el.remove();
  } finally {
    await as(3);
    expect(await shareMyPin({ ...pin, city: "" })).toMatchObject({ done: true });
  }
});

test("renewing a Lease keeps the holder label chosen outside the web", async () => {
  await as(2);
  const { write } = await import("@/lib/fleet/read");
  const name = "m1-pro";
  const r = await write("/fleet", "POST /api/devices/{name}/lease", {
    params: { name },
    body: { holder: "bench", ttl_sec: 3600 },
  });
  expect(r.ok).toBe(true);
  try {
    const renewed = await takeLease(name, 2);
    expect(renewed, renewed.said).toMatchObject({ done: true });
  } finally {
    await endLease(name);
  }
});

test("Lease and job writes are answered by labd", async () => {
  await as(2);
  const name = "m1-pro";
  expect(await queueJob(name, { kind: "run", tests: [] })).toMatchObject({ done: false, said: expect.stringContaining("lab lease") });
  for (const hours of [0, 6]) expect(await takeLease(name, hours)).toMatchObject({ done: true });
  const queued = await queueJob(name, { kind: "run", tests: [] });
  expect(queued, queued.said).toMatchObject({ done: true, job: expect.any(String) });
  if (!queued.done || !queued.job) throw Error("No job");
  const waiting = await queueJob(name, { kind: "run", tests: [] });
  if (!waiting.done || !waiting.job) throw Error(waiting.said);
  const undo = await undoJob(waiting.job);
  expect(undo, undo.said).toMatchObject({ done: true });
  expect(await cancelJob(queued.job)).toMatchObject({ done: true });
  const again = await retryJob(waiting.job);
  expect(again).toMatchObject({ done: true });
  if (!again.done) throw Error("No retry");
  expect(await cancelJob(again.id)).toMatchObject({ done: true });
  for (const r of [
    await queueJob(name, { kind: "compare", before: "current", after: "missing", tier: "default" }),
    await queueJob(name, { kind: "performance", release: "missing" }),
    await queueJob(name, { kind: "boot", kernel: "missing", cmdline: "" }),
  ])
    expect(r).toMatchObject({ done: false, said: expect.stringMatching(/./) });
  expect(await endLease(name)).toMatchObject({ done: true });
  for (const r of [
    await hardReset(name),
    await provingReset(name, "left"),
    await markCounted(name, true),
    await markHandle("missing", "ada"),
    await undoJob("j-missing"),
    await cancelJob("j-missing"),
    await retryJob("j-missing"),
    await undoRetry("j-missing"),
  ])
    expect(r.done).toBe(false);
  expect(await changeWindow("vol-air", "vol-air", { mode: "closed" })).toHaveProperty("refused");
});

test("a session ending cuts an in-flight journal and its response cannot be cached", async () => {
  const { fakeLabd } = await import("../fake-labd");
  const { relay } = await import("@/lib/labd/relay");
  const { setSessionStore, sessionStore } = await import("@/lib/labd/sessions");
  const fake = await fakeLabd();
  try {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", fake.socket);
    setSessionStore({ active: async () => true, applyCut: async () => {}, deleteSession: async () => {} });
    fake.answer((_, r) => {
      r.write("first");
      setTimeout(() => r.end("later"), 100);
    });
    const response = await relay(
      { signedIn: true, account: 1, session: "watch", sessionBegan: new Date() },
      "/relay/api/devices/m1-pro/logs",
      "?source=journal",
      new Headers(),
    );
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const body = response.text();
    await sessionStore().deleteSession("watch");
    await expect(body).rejects.toThrow();
  } finally {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
    await fake.stop();
  }
});

test("every labelled button contains its visible words", async () => {
  await as(1);
  for (const page of [Mac, Fleet, Jobs, Job]) {
    const el = await render(await page(props));
    for (const b of el.querySelectorAll("button[aria-label],a[aria-label]"))
      expect(b.getAttribute("aria-label")?.toLowerCase()).toContain(b.textContent.trim().toLowerCase());
  }
});
test("Fleet and Jobs keep the old destinations and filters", async () => {
  await as(1);
  const fleet = await render(await Fleet(props));
  for (const words of ["Mine", "Leased by me", "Enroll a Mac", "Live", "Records"]) expect(fleet.textContent).toContain(words);
  for (const page of [Mac, Jobs]) expect((await render(await page(props))).querySelector('a[href^="/boot"]')).toBeTruthy();
  expect((await render(await Mac(props))).textContent).toContain("Replace a sign-in");
});
test("the web asks labd before confirming a Hard reset", async () => {
  await as(1);
  const r = await hardReset("m1-pro");
  expect(r).toMatchObject({ done: false, confirm: expect.stringContaining("m1-pro") });
});
test("cross-site screen and journal reads are refused before opening", async () => {
  const { relay } = await import("@/lib/labd/relay");
  await as(1);
  for (const path of ["logs", "screens/latest", "screens"])
    for (const headers of [new Headers({ "sec-fetch-site": "cross-site" }), new Headers({ origin: "https://other.invalid" })])
      expect((await relay(viewer, "/relay/api/devices/m1-pro/" + path, "", headers)).status).toBe(403);
});

test("watching has a session limit and closes on loss of access", async () => {
  const { fakeLabd } = await import("../fake-labd");
  const { relay } = await import("@/lib/labd/relay");
  const fake = await fakeLabd();
  const stop = new AbortController();
  await as(1);
  try {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", fake.socket);
    fake.answer((q, r) => {
      if (q.url.startsWith("/api/macs/")) {
        r.writeHead(403);
        r.end();
        return;
      }
      r.write("first");
    });
    const get = (path: string) => relay(viewer, "/relay/api/devices/m1-pro/" + path, "", new Headers(), stop.signal);
    const open = await Promise.all(["logs", "screens/latest", "logs", "screens/latest"].map(get));
    const bodies = open.map((r) =>
      r.text().then(
        () => false,
        () => true,
      ),
    );
    expect((await get("logs")).status).toBe(429);
    expect(await Promise.all(bodies)).toEqual([true, true, true, true]);
  } finally {
    stop.abort();
    vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
    await fake.stop();
  }
}, 10000);

test("a Volunteer sees only their own Mac and jobs over JSON", async () => {
  const { callLabd } = await import("@/lib/labd/client");
  await as(4);
  const own = await callLabd(viewer, "GET /api/fleet-own", {});
  const mac = await callLabd(viewer, "GET /api/macs/{name}", { params: { name: "vol-air" }, query: {} });
  expect(own.ok && own.data.cards?.map((c) => c.name)).toEqual(["vol-air"]);
  expect(mac.ok && mac.data.Jobs?.map((j) => j.id)).toEqual(["j-test"]);
  for (const r of [own, mac]) expect(JSON.stringify(r)).not.toContain("m1-pro");
  expect((await callLabd(viewer, "GET /api/job-list", { query: {} })).ok).toBe(false);
  expect((await callLabd(viewer, "GET /api/jobs/{id}/view", { params: { id: "j-other" }, query: {} })).ok).toBe(false);
});
test("the live tab offers Capture, the intervals, sources and 500 lines", async () => {
  await as(1);
  const fetcher = vi.fn().mockResolvedValue(new Response("now message"));
  vi.stubGlobal("fetch", fetcher);
  try {
    const root = await render(await Mac({ params: Promise.resolve({ name: "m1-pro" }), searchParams: Promise.resolve({ tab: "live" }) }));
    for (const word of ["Capture", "3 s", "10 s", "30 s", "Kernel", "Events", "Read again"]) expect(root.textContent).toContain(word);
    expect(fetcher.mock.calls[0][0]).toContain("lines=500");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("Publish follows labd on Fleet, the Mac, its inspector and the job", async () => {
  await as(1);
  const opened = { params: Promise.resolve({ name: "m1-pro", id: "j-other" }), searchParams: Promise.resolve({ mac: "m1-pro" }) };
  const root = await render(await Fleet(opened));
  for (const el of [
    root.querySelector("details:has(a[href='/macs/m1-pro'])"),
    root.querySelector("aside"),
    await render(await Mac(opened)),
    await render(await Job(opened)),
  ]) {
    expect(el?.textContent).toContain("Publish");
  }
  const job = await render(await Job(opened));
  expect(job.querySelector("#compare-title + p a")?.getAttribute("href")).toBe("/results/compares/j-other");
  await click(byText(job, "button", "Publish"));
  await click(byText(job, "button", "Publish Compare"));
  await until(() => job.textContent.includes("Compare published"));
  expect(job.textContent).toContain("Compare published");
  expect((await render(await Job(opened))).textContent).not.toContain("Publish Compare");
});
test("the viewer and the cable reach labd", async () => {
  const name = "m1-pro";
  await as(1);
  const r = await hardReset(name);
  if (r.done || !r.confirm) throw Error("missing confirmation");
  const sentence = r.confirm;
  for (const account of [2, 3, 4]) {
    await as(account);
    const refused = await hardReset(name, sentence);
    expect(refused.done).toBe(false);
    if (account === 2) expect(refused.said).toContain("lab lease");
  }
  await as(1);
  const client = await import("@/lib/labd/client");
  const calls = vi.spyOn(client, "callLabd");
  try {
    for (const port of ["left", "middle", "right"]) {
      const result = await provingReset(name, port);
      expect(result.said).toMatch(/Proving reset|Out-of-band|port/);
      expect(calls.mock.calls.at(-1)?.slice(1, 3)).toEqual(["POST /api/devices/{name}/reset", { params: { name }, query: { prove: port } }]);
    }
  } finally {
    calls.mockRestore();
  }
  const adminJob = await queueJob(name, { kind: "run", tests: [] });
  expect(adminJob, adminJob.said).toMatchObject({ done: true });
  if (adminJob.done && adminJob.job) await cancelJob(adminJob.job);
});

test("the Fleet row sends labd's sentence only on the second press", async () => {
  await as(1);
  const { load } = await import("@/app/(lab)/fleet/data");
  const { RowMenu } = await import("@/components/fleet/row-menu");
  const fleet = await load();
  if (fleet.kind !== "ok") throw Error("missing Fleet");
  const row = fleet.data.macs.find(({ row }) => row.name === "m1-pro")!.row;
  // Offer the button as on a wired Mac. The local lab has no controller
  // and must still refuse the confirmed request.
  const root = await render(
    <RowMenu row={{ ...row, menu: { ...row.menu, reset: true, reset_why: "", reset_sentence: "local copy" } }} card={false} />,
  );
  const client = await import("@/lib/labd/client");
  const calls = vi.spyOn(client, "callLabd");
  try {
    await click(byText(root, "button", "Hard reset"));
    await until(() => !!root.querySelector('[role="group"]'));
    expect(calls).toHaveBeenCalledTimes(1);
    const answer = await calls.mock.results[0].value;
    expect(answer.data.confirm).toContain("m1-pro");
    expect(root.textContent).toContain(answer.data.confirm);
    await click(byText(root, "button", "Hard reset m1-pro"));
    await until(() => !root.querySelector('[role="group"]'));
    expect(calls.mock.calls.map((c) => c.slice(1, 3))).toEqual(
      ["", answer.data.confirm].map((confirm) => ["POST /api/macs/{name}/hard-reset", { params: { name: "m1-pro" }, body: { confirm } }]),
    );
    expect(root.textContent).toContain("no Hard reset was sent");
  } finally {
    calls.mockRestore();
  }
});

test("a Volunteer can follow Lend a Mac from Fleet", async () => {
  await as(4);
  const fleet = await render(await Fleet(props));
  expect(byText(fleet, "a", "Lend a Mac")?.getAttribute("href")).toBe("/lend");
});

test("the full log requires the same origin and the viewer's own access", async () => {
  const { relay } = await import("@/lib/labd/relay");
  await as(4);
  const log = (id: string, headers = new Headers()) => relay(viewer, "/relay/api/jobs/" + id + "/log", "", headers);
  expect(await (await log("j-test")).text()).toContain("bad()");
  expect([403, 404]).toContain((await log("j-other")).status);
  for (const headers of [new Headers({ origin: "https://other.invalid" }), new Headers({ "sec-fetch-site": "cross-site" })])
    expect((await log("j-test", headers)).status).toBe(403);
});

test("a session shares one Mac check, keeps only the offered image and caps full logs too", async () => {
  const { fakeLabd } = await import("../fake-labd");
  const { relay } = await import("@/lib/labd/relay");
  const fake = await fakeLabd();
  const stop = new AbortController();
  await as(4);
  const screen = "/api/devices/vol-air/screens/kept.png";
  let checks = 0;
  const ended: string[] = [];
  try {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", fake.socket);
    fake.answer((q, r) => {
      if (q.url.startsWith("/api/macs/")) {
        r.setHeader("Content-Type", "application/json");
        r.end(JSON.stringify({ Live: { NotNow: "offline", Screen: ++checks === 1 ? screen : "" } }));
      } else r.write("first");
    });
    const get = (path: string) => relay(viewer, "/relay" + path, "", new Headers(), stop.signal);
    const log = "/api/jobs/j-test/log";
    const journal = "/api/devices/vol-air/logs";
    const paths = [screen, journal, screen + "2", log];
    const open = await Promise.all(paths.map(get));
    const bodies = open.map((r, i) => r.text().catch(() => ended.push(paths[i])));
    expect((await get(log)).status).toBe(429);
    await vi.waitFor(() => expect(ended.sort()).toEqual([journal, screen + "2"]), { timeout: 1800 });
    expect(checks).toBe(1);
    await vi.waitFor(() => expect(ended).toContain(screen), { timeout: 2000 });
    expect(checks).toBe(2);
    expect(ended).not.toContain(log);
    stop.abort();
    await Promise.all(bodies);
  } finally {
    stop.abort();
    vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
    await fake.stop();
  }
}, 10000);

test("Fleet commands open the row's own confirmation and omit refused actions", async () => {
  const { RowMenu } = await import("@/components/fleet/row-menu");
  const { load } = await import("@/app/(lab)/fleet/data");
  await as(1);
  const fleet = await load();
  if (fleet.kind !== "ok") throw Error("missing Fleet");
  const row = fleet.data.macs.find(m => m.row.name === "m1-pro")!.row;
  const el = await render(<CommandRegistry>
    <RowMenu row={{ ...row, mine: true, menu: { ...row.menu, reset: true, reset_why: "offline" } }} card={false} />
    <Commands />
  </CommandRegistry>);
  const menu = el.querySelector("nav")!;
  expect(menu.textContent).not.toContain("Hard reset");
  await click(byText(menu, "button", "End the Lease on m1-pro"));
  expect(el.querySelector("details")?.open).toBe(true);
  expect(el.querySelector('[role="group"]')?.textContent).toContain("End my Lease");
});

test("a Fleet row shows the Mac picture, agent versions, cable and handle", async () => {
  const { FleetTable } = await import("@/components/fleet/fleet-table");
  const { readView } = await import("@/lib/fleet/list");
  const { load } = await import("@/app/(lab)/fleet/data");
  await as(1);
  const fleet = await load();
  if (fleet.kind !== "ok") throw Error("missing Fleet");
  const mac = fleet.data.macs[0];
  const row = { ...mac.row, picture: "pro-14", old_agent: "1.0", lab_agent: "2.0", cable: "sighted",
    handle: { handle: "grace", words: "@grace · validated", state: "validated" } };
  const root = await render(<FleetTable macs={[{ ...mac, row }]} at={fleet.data.at} view={readView({})} />);
  const cell = root.querySelector("tbody td")!;
  expect(cell.querySelector("img")?.getAttribute("src")).toContain("pro-14.svg");
  for (const mark of ["lab-agent 1.0 · lab has 2.0", "Cable · sighted", "@grace · validated"]) expect(cell.textContent).toContain(mark);
});

// Start from labd's real answers. Play offers that need a waiting Mac or
// an external account, and check what the page sends back over the socket.
async function withOffers(check: (fake: import("../fake-labd").FakeLabd) => Promise<void>) {
  const { fakeLabd } = await import("../fake-labd");
  const { callLabd } = await import("@/lib/labd/client");
  await as(1);
  const mac = await callLabd(viewer, "GET /api/macs/{name}", { params: { name: "vol-air" } });
  const job = await callLabd(viewer, "GET /api/jobs/{id}/view", { params: { id: "j-test" } });
  if (!mac.ok || !job.ok) throw Error("missing Mac or job");
  mac.data.Hands = "j-test";
  mac.data.MacOSWait = "noon";
  mac.data.Mac.handle = { handle: "grace", words: "@grace", state: "validated" };
  mac.data.Mac.acts.handle = "";
  job.data.acts = { ...job.data.acts, done: true, publish: true };
  const fake = await fakeLabd();
  try {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", fake.socket);
    fake.answer((q, r) => {
      if (q.method === "GET") return r.end(JSON.stringify(q.url.startsWith("/api/macs/") ? mac.data : job.data));
      if (q.method === "PATCH" && JSON.parse(q.body).replace === false) {
        r.writeHead(409);
        return r.end("vol-air is signed in as @grace from the Mac. Replace overwrites that: the Mac is signed out, and @edith is its handle, not validated.");
      }
      r.end("{}");
    });
    await check(fake);
  } finally {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
    await fake.stop();
  }
}

test("the Mac relays the conflict before Replace and Refresh", async () => {
  await withOffers(async fake => {
    const root = await render(await Mac(props));
    const input = root.querySelector<HTMLInputElement>("#marks-title + div input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "edith");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const mark = () => click(byText(root, "button", "Mark vol-air's handle"));
    await mark();
    await until(() => root.textContent.includes("Replace overwrites"));
    expect(root.textContent).toContain("vol-air is signed in as @grace from the Mac. Replace overwrites that: the Mac is signed out, and @edith is its handle, not validated.");
    await click(root.querySelector('#marks-title + div input[type="checkbox"]'));
    await mark();
    expect(fake.seen.filter(q => q.method === "PATCH")).toHaveLength(1);
    await click(byText(root, "button", "Replace the sign-in"));
    await until(() => root.textContent.includes("Mac handle changed."));
    await click(byText(root, "button", "Refresh from GitHub"));
    await until(() => fake.seen.length >= 4);
    expect(fake.seen.filter(q => q.method === "PATCH").map(q => [q.url, JSON.parse(q.body)])).toEqual([
      ["/api/devices/vol-air", { handle: "edith", replace: false }],
      ["/api/devices/vol-air", { handle: "edith", replace: true }],
      ["/api/devices/vol-air", { refresh: true }],
    ]);
  });
});

test.each([
  [Mac, "Done", "Done", "/api/compares/j-test/done", "Hands-on step done."],
  [Job, "Done", "Done", "/api/compares/j-test/done", "Hands-on step done."],
  [Mac, "I am at the Mac", "Boot macOS", "/api/devices/vol-air/macos/at-mac", "The lab knows you are at the Mac."],
  [Job, "Publish", "Publish report", "/api/jobs/j-test/publish", "Report published."],
] as const)("%s asks twice for %s", async (page, label, confirm, path, result) => {
  await withOffers(async fake => {
    const root = await render(await page(props));
    await click(byText(root, "button", label));
    expect(fake.seen.filter(q => q.method === "POST")).toHaveLength(0);
    await click(byText(root, '[role="group"] button', confirm));
    await until(() => root.textContent.includes(result));
    expect(root.textContent).toContain(result);
    expect(fake.seen.filter(q => q.method === "POST").map(q => q.url)).toEqual([path]);
  });
});

test("auto capture stops asking in a hidden tab and resumes when visible", async () => {
  const { LiveScreen } = await import("@/components/fleet/live-screen");
  const actions = await import("@/app/(lab)/fleet/actions");
  const { load } = await import("@/app/(lab)/macs/data");
  await as(1);
  const mac = await load("m1-pro", { tab: "live" });
  if (mac.kind !== "ok" || !mac.data.page.Live) throw Error("missing Live");
  const capture = vi.spyOn(actions, "capture").mockResolvedValue({ done: true, said: "Captured" });
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.useFakeTimers();
  try {
    const root = await render(<LiveScreen name="m1-pro" live={mac.data.page.Live} src="" level={2} />);
    const interval = root.querySelector("select")!;
    await act(async () => {
      interval.value = "3";
      interval.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await advance(3000);
    expect(capture).toHaveBeenCalledWith("m1-pro");
    hidden.mockReturnValue(true);
    await advance(9000);
    expect(capture).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    await advance(3000);
    expect(capture).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    hidden.mockRestore();
    capture.mockRestore();
  }
});

test("Fleet, the Mac and Jobs subscribe to the shell's live stream", async () => {
  const { Interests } = await import("@/lib/live");
  const layouts = [
    (await import("@/app/(lab)/fleet/layout")).default,
    (await import("@/app/(lab)/macs/layout")).default,
    (await import("@/app/(lab)/jobs/layout")).default,
  ];
  for (const [index, Layout] of layouts.entries()) {
    const interests = new Set<readonly import("@/lib/live").LiveKey[]>();
    await render(<Interests value={interests}><Layout>page</Layout></Interests>);
    expect([...interests]).toEqual([index === 2 ? ["jobs"] : ["fleet", "jobs", "screen", "journal"]]);
  }
});

test("the job command asks to cancel and never offers Retry on a running job", async () => {
  const { JobActions } = await import("@/components/jobs/job-actions");
  const { load } = await import("@/app/(lab)/jobs/[id]/data");
  await as(1);
  const data = await load("j-test");
  if (data.kind !== "ok") throw Error("missing job");
  const root = await render(<CommandRegistry>
    <JobActions job={{ ...data.data.job, state: "testing" }} acts={{ cancel: true, retry: true }} done={false} />
    <Commands />
  </CommandRegistry>);
  const commands = root.querySelector("nav")!;
  expect(commands.textContent).toBe("Cancel job j-test");
  await click(commands.querySelector("button"));
  expect(root.querySelector('[role="group"]')?.textContent).toContain("Cancel job j-test on vol-air?");
});

test("the Volunteer gets the update command and can read the kept image while watching is unavailable", async () => {
  const { relay } = await import("@/lib/labd/relay");
  const { load } = await import("@/app/(lab)/macs/data");
  await as(4);
  const overview = await render(await Mac(props));
  expect(byText(overview, "code", "sudo lab-agent update")).toBeTruthy();
  const mac = await load("vol-air", { tab: "live" });
  if (mac.kind !== "ok") throw Error("missing Mac");
  expect(mac.data.page.Live?.NotNow).toBeTruthy();
  const live = await render(await Mac({ ...props, searchParams: Promise.resolve({ tab: "live" }) }));
  const src = live.querySelector("#screen-vol-air")?.closest("section")?.querySelector("img")?.getAttribute("src");
  expect(src).toBe("/relay/api/devices/vol-air/screens/123.jpg");
  const image = await relay(viewer, src!, "", new Headers());
  expect(image.status).toBe(200);
  expect(await image.text()).toBe("kept");
});
