import { describe, expect, test } from "vitest";
import { spans, spread } from "@/lib/fleet/charts";

describe("spread", () => {
  test("leaves labels far apart where they are", () => {
    expect(spread([{ name: "a", value: 1 }, { name: "b", value: 5 }], 1)).toEqual({ a: 0, b: 0 });
  });
  test("moves close labels apart, about their middle", () => {
    const m = spread([{ name: "a", value: 10 }, { name: "b", value: 10.2 }, { name: "c", value: 20 }], 1);
    expect(10.2 + m.b - (10 + m.a)).toBeCloseTo(1);
    expect(m.c).toBeLessThanOrEqual(0);
  });
});

describe("spans", () => {
  const t = { from: "2026-12-18T14:00:00Z", to: "2026-12-19T14:00:00Z", macs: [] };
  test("fills the gaps with Unknown, start and end included", () => {
    const got = spans(t, [{ start: "2026-12-18T16:00:00Z", end: "2026-12-18T18:00:00Z", state: "busy" }]);
    expect(got.map((s) => s.state)).toEqual(["unknown", "busy", "unknown"]);
    expect(new Date(got[2].end).toISOString()).toBe("2026-12-19T14:00:00.000Z");
  });
  test("is one Unknown for a Mac the lab never heard", () => {
    expect(spans(t, []).map((s) => s.state)).toEqual(["unknown"]);
  });
});
