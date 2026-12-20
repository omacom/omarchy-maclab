// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { approve as fixtureApproval, load } from "@/app/(lab)/sign-in/mac/[id]/data";
import { Approval, type Pending } from "@/components/sign-in/approval";

beforeEach(() => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
});

// Approving is one press: the page asks labd once, and shows how it ended in
// place of the button.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
});

type Ended = NonNullable<Awaited<ReturnType<typeof fixtureApproval>>>;
const ended = async (id: string) => (await fixtureApproval(id))!;
// The fixture's answer, read before the press: the press then waits on no file.
const answers = async (id: string) => {
  const answer = await ended(id);
  return async () => answer;
};

async function shown(id: string, approve: () => Promise<Ended>) {
  const pending = (await load(id)) as Pending;
  const at = document.createElement("div");
  document.body.append(at);
  root = createRoot(at);
  await act(async () => root!.render(<Approval pending={pending} approve={approve} back={`/sign-in/mac/${id}`} />));
  return at;
}

const button = (at: HTMLElement) => at.querySelector("button");

async function press(at: HTMLElement, times = 1) {
  await act(async () => {
    for (let i = 0; i < times; i++) button(at)?.click();
  });
}

describe("approving a lab sign-in", () => {
  test("asks labd once, however often it is pressed, and says the Mac is signed in", async () => {
    let answer: (v: Ended) => void = () => {};
    const approve = vi.fn(() => new Promise<Ended>((resolve) => (answer = resolve)));
    const at = await shown("maintainer", approve);

    await press(at, 3);
    expect(approve).toHaveBeenCalledTimes(1);
    expect(button(at)?.disabled).toBe(true);
    expect(button(at)?.textContent).toBe("Approving…");

    await act(async () => answer(await ended("maintainer")));
    expect(approve).toHaveBeenCalledTimes(1);
    expect(button(at)).toBeNull();
    expect(at.querySelector("[role=status]")?.textContent).toContain(
      "m2-max is signed in as @ravi. Its runs are published as Verified runs.",
    );
    expect(at.textContent).toContain("You can close this tab: lab sign-in has the answer too.");
  });

  test("shows a Volunteer's Mac signed in with no Lease", async () => {
    const at = await shown("volunteer", await answers("volunteer"));
    await press(at);
    expect(at.querySelector("[role=status]")?.textContent).toContain("vol-air is signed in as @grace.");
  });

  for (const [id, said] of [
    ["no-lease", "@ravi needs their own Lease on m2-max for lab sign-in: `lab lease m2-max`"],
    ["revoked", "the Lab token that asked was revoked while its request was on the way"],
    ["role-changed", "@grace's role in the lab changed while the request was on the way"],
    ["replace-needed", "run lab sign-in m2-max --replace"],
    ["silent-mac", "m2-max did not answer within 20s: it may be off, asleep or out of reach. Nothing was changed."],
    ["blocked", "This GitHub account is blocked from Omarchy Mac Lab."],
    ["session-cut", "Your session has ended, so nothing was signed in: sign in again."],
  ] as const) {
    test(`shows labd's refusal plainly: ${id}`, async () => {
      const at = await shown(id === "role-changed" ? "volunteer" : "maintainer", await answers(id));
      await press(at);
      const alert = at.querySelector("[role=alert]");
      expect(alert?.textContent).toContain(said);
      expect(alert?.textContent).toContain("was not signed in");
      expect(button(at)).toBeNull();
    });
  }

  test("says an address used meanwhile is no use, and that lab sign-in knows how it ended", async () => {
    const at = await shown("maintainer", await answers("second-approval"));
    await press(at);
    const alert = at.querySelector("[role=alert]")?.textContent ?? "";
    expect(alert).toContain("This address is no use any more");
    expect(alert).toContain("That lab sign-in address is stale or used. Run lab sign-in again.");
    expect(alert).toContain("If it was approved in another tab, lab sign-in has the answer.");
    expect(alert).not.toContain("was not signed in");
  });

  test("asks a person whose session was cut to sign in again, back to the address, which says whether it still waits", async () => {
    const at = await shown("maintainer", await answers("session-cut"));
    await press(at);
    const again = [...at.querySelectorAll("a")].find((a) => a.textContent === "Sign in again");
    expect(again?.getAttribute("href")).toBe("/sign-in?return=%2Fsign-in%2Fmac%2Fmaintainer");
  });

  test("says it does not know how it ended when labd could not be asked, and points at lab sign-in", async () => {
    const at = await shown("maintainer", await answers("approve-unreachable"));
    await press(at);
    expect(at.querySelector("[role=alert]")?.textContent).toContain(
      "The lab could not be reached, so this page cannot tell whether m2-max was signed in. lab sign-in has the answer.",
    );
    expect(button(at)).toBeNull();
  });

  test("says so, and offers no second try, when the approval itself fails", async () => {
    const at = await shown("maintainer", () => Promise.reject(new Error("the action failed")));
    await press(at);
    expect(at.querySelector("[role=alert]")?.textContent).toContain("cannot tell whether m2-max was signed in");
    expect(button(at)).toBeNull();
  });
});
