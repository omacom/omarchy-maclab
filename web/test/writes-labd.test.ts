import { expect, test, vi } from "vitest";
import { callLabd, webItself } from "@/lib/labd/client";
import { admin, startLabd } from "./labd";
import { seed as seedFleet } from "./fleet-seed";
import { seedPerformance, maintainer, volunteer } from "./perf-browser";
import { proved, records, rerunQueued } from "./recorded";

test("the browser's simulated Mac can prove its cable and the Performance rerun queues", async () => {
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
  } finally {
    vi.unstubAllEnvs();
    await labd.stop();
  }
}, 120_000);
