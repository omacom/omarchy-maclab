import { beforeEach, describe, expect, test, vi } from "vitest";
import { load, type StatusView } from "@/app/(lab)/status/data";
import { StatusShown } from "@/components/status/status";
import { axeViolations, render } from "@/test/static-render";
import notLooked from "@/test/fixtures/status/not-looked.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

beforeEach(() => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
});

// /status, for anyone: what labd's own /status shows (page_status.go,
// status.html), the same for every kind of viewer.

const page = (view: StatusView) => render(<StatusShown view={view} />);

describe("Status", () => {
  test("shows each of the lab's parts with its state, and when the lab looked", async () => {
    const { document, text } = page((await load())!);
    expect(document.querySelector("h1")?.textContent).toBe("Status");
    const rows = [...document.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(rows).toEqual([
      ["Server", "up since Sat 19 Dec 09:12 AEST, release v1.4.2"],
      ["Tunnel", "connected"],
      ["Builder", "asking for work"],
      ["Out-of-band controller", "not answering since Sun 20 Dec 17:51 AEST"],
      ["Last good backup", "Sun 20 Dec 03:00 AEST, 15 h 4 min ago"],
      ["Last Restore drill", "none yet"],
      ["Last restart", "the mini on Sat 19 Dec 09:11 AEST"],
    ]);
    expect(text).toContain("Looked at Sun 20 Dec 18:04 AEST. The lab looks once a minute; times are Brisbane's.");
  });

  test("marks a part that is bad, and one that is not watched, beside its words", async () => {
    const { document } = page((await load())!);
    const state = (name: string) =>
      [...document.querySelectorAll("dt")].find((dt) => dt.textContent === name)?.nextElementSibling?.getAttribute("data-state");
    expect(state("Out-of-band controller")).toBe("bad");
    expect(state("Last Restore drill")).toBe("none");
    expect(state("Tunnel")).toBe("ok");
  });

  test("says the lab has not looked yet when it has just started", () => {
    const { document, text } = page({ kind: "status", status: notLooked });
    expect(document.querySelectorAll("dt")).toHaveLength(0);
    expect(text).toContain("The lab has just started and has not looked yet. The lab looks once a minute; times are Brisbane's.");
  });

  test("shows labd's sentence when it refuses", () => {
    const { document } = page({ kind: "refused", sentence: "The lab couldn't read its status." });
    expect(document.querySelector("[role=alert]")?.textContent).toContain("The lab couldn't read its status.");
  });

  test("is the Dark page when labd cannot be reached", () => {
    const { text } = page({ kind: "dark" });
    expect(text).toContain("Omarchy Mac Lab cannot be reached right now");
  });

  test("passes axe in every state", async () => {
    for (const view of [(await load())!, { kind: "status", status: notLooked }, { kind: "refused", sentence: "No." }, { kind: "dark" }] as StatusView[]) {
      expect(await axeViolations(page(view).window), view.kind).toEqual([]);
    }
  });
});
