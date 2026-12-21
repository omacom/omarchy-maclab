import { afterEach, expect, test, vi } from "vitest";
import { callLabd, webItself } from "@/lib/labd/client";
import { forgetKey } from "@/lib/labd/pass";
import { admin, startLabd } from "./labd";
import { seed as seedFleet } from "./fleet-seed";
import { seedPerformance, maintainer, volunteer } from "./perf-browser";
import { proved, records, rerunQueued } from "./recorded";

afterEach(() => {
  forgetKey();
  vi.unstubAllEnvs();
});

test("Performance queues and the simulated Mac stages a job after Proving reset, idle clean-up and sign-in", async () => {
  const labd = await startLabd((dir, ready) => {
    seedPerformance(dir, ready, true);
    seedFleet(dir, ready, volunteer.account);
  }, "m1-pro", true);
  try {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
    vi.stubEnv("LAB_WEB_PASS_KEY", labd.keyFile);
    vi.stubEnv("LAB_WEB_SIGN_IN", "on");
    for (const body of [admin, maintainer])
      expect((await callLabd(webItself, "POST /api/web/sign-in", { body })).ok).toBe(true);
    const viewer = { signedIn: true as const, account: maintainer.account, session: "test", sessionBegan: new Date() };
    const perf = await callLabd(viewer, "GET /api/perf/macs", { query: { set: "bench-1" } });
    expect(perf).toMatchObject({ ok: true, data: expect.arrayContaining([expect.objectContaining({ name: "bench-pro", rerun: "9.9" })]) });
    const result = await callLabd(viewer, "POST /api/perf/rerun", { body: { mac: "bench-pro", release: "9.9" } });
    expect(result.ok).toBe(true);
    await records(labd)("rerun", rerunQueued);

    const owner = { ...viewer, account: admin.account };
    const params = { name: "study-pro" };
    expect(await callLabd(owner, "GET /api/macs/{name}", { params })).toMatchObject({
      ok: true, data: { Mac: { acts: { prove: "" } } },
    });
    await labd.beforeReset();
    const prove = callLabd(owner, "POST /api/devices/{name}/reset", { params, query: { prove: "middle" } });
    await expect.poll(labd.proofs).toBe(1);
    expect((await labd.afterReset(prove)).ok).toBe(true);
    await records(labd)("Proving reset", proved);

    // Let the idle Mac receive labd's startup clean-up before sign-in.
    await expect.poll(() => labd.checkIn(true), { timeout: 16_000 }).toBe(true);
    const ticket = await labd.macSignIn();
    const [approval] = await Promise.all([
      callLabd(owner, "POST /api/sign-in/mac/{id}/approve", { params: { id: ticket.path.split("/").pop()! } }),
      ticket.answer(),
    ]);
    expect(approval.ok).toBe(true);
    await records(labd)("Approve Mac sign-in", async () => await ticket.state() === "done");
    await labd.checkIn();
    const job = await callLabd(owner, "POST /api/jobs", { body: { device: params.name, holder: admin.handle } });
    if (!job.ok) throw Error("labd refused the simulated Mac's job");
    await records(labd)("the simulated Mac started staging", "SELECT state='staging' FROM jobs WHERE id=?", job.data.id);
  } finally {
    await labd.stop();
  }
}, 120_000);

test("Proving reset leaves study-pro unplaced if it keeps its boot or another Mac restarts too", async () => {
  const labd = await startLabd(seedFleet, "m1-pro", true, false, "1s");
  try {
    vi.stubEnv("LAB_WEB_LABD_SOCKET", labd.socket);
    vi.stubEnv("LAB_WEB_PASS_KEY", labd.keyFile);
    vi.stubEnv("LAB_WEB_SIGN_IN", "on");
    expect((await callLabd(webItself, "POST /api/web/sign-in", { body: admin })).ok).toBe(true);
    const owner = { signedIn: true as const, account: admin.account, session: "test", sessionBegan: new Date() };
    const reset = () => callLabd(owner, "POST /api/devices/{name}/reset", {
      params: { name: "study-pro" }, query: { prove: "middle" },
    });
    for (const [fault, reason] of [
      ["same boot", "study-pro did not return on a new boot"],
      ["peer restarted", "m1-pro restarted too"],
    ] as const) {
      const count = labd.proofs();
      await labd.beforeReset(fault);
      const answer = reset();
      await expect.poll(labd.proofs).toBe(count + 1);
      expect(await labd.afterReset(answer)).toMatchObject({
        ok: false, refusal: { status: 409, sentence: expect.stringContaining(reason) },
      });
      await records(labd)("study-pro stayed unplaced", "NOT EXISTS(SELECT 1 FROM sightings WHERE mac='study-pro')");
    }
    await labd.beforeReset();
    const answer = reset();
    await expect.poll(labd.proofs).toBe(3);
    expect((await labd.afterReset(answer)).ok).toBe(true);
    await records(labd)("Proving reset", proved);
  } finally {
    await labd.stop();
  }
}, 30_000);
