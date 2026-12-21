import { expect, test, vi } from "vitest";
import { callLabd, webItself } from "@/lib/labd/client";
import { admin, startLabd } from "./labd";
import { seed as seedFleet } from "./fleet-seed";
import { seedPerformance, maintainer, volunteer } from "./perf-browser";
import { proved, records, rerunQueued } from "./recorded";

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
    vi.unstubAllEnvs();
    await labd.stop();
  }
}, 120_000);
