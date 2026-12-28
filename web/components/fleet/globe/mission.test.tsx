// @vitest-environment jsdom
import { act } from "react";
import { expect, test, vi } from "vitest";
import { render } from "@/test/dom";
import type { GlobeMac } from "@/lib/fleet/globe";
import { useSignals } from "./mission";

test("a simultaneous arrival does not swallow the failure on the next ring", async () => {
  const mac: GlobeMac = {
    name: "air", host: "", lab: true, picture: "air", state: "Ready", stateClass: "ready", chip: "M1",
    joined: 2500, activity: [{ id: "run", phase: "done", at_ms: 2200, outcome: "tests_failed" }],
  };
  function Feed({ live }: { live: GlobeMac[] }) {
    const signals = useSignals({
      live, observed: new Date(live.length ? 3000 : 2000).toISOString(), mission: false,
      replay: false, blocked: false, focus: () => {},
    });
    return <span>{signals.flash?.signal}</span>;
  }
  vi.useFakeTimers();
  const page = await render(<Feed live={[]} />);
  try {
    await page.rerender(<Feed live={[mac]} />);
    expect(page.container.textContent).toBe("join");
    await page.rerender(<Feed live={[mac]} />);
    act(() => { vi.advanceTimersByTime(1600); });
    expect(page.container.textContent).toBe("fail");
    act(() => { vi.advanceTimersByTime(5000); });
    expect(page.container.textContent).toBe("");
  } finally {
    page.unmount();
    vi.useRealTimers();
  }
});
