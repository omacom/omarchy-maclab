import { beforeEach, describe, expect, test, vi } from "vitest";
import { approve, load } from "@/app/(lab)/sign-in/mac/[id]/data";
import { ApprovalEnded } from "@/components/sign-in/approval";
import { SignInForm } from "./sign-in-form";
import { SignInPage } from "@/components/sign-in/sign-in-page";
import { axeViolations, render } from "@/test/static-render";


vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

beforeEach(() => {
  vi.stubEnv("LAB_WEB_FIXTURES", "1");
});
// The browser step of `lab sign-in <mac>`, in each state labd can leave it.

const never = async () => {
  throw new Error("approved while rendering");
};

test("GitHub sign-in shows the Omarchy mark and preserves the requested page", () => {
  const { document } = render(<SignInForm back="/fleet?view=globe" />);
  expect(document.querySelector("svg .fill-omarchy")).toBeTruthy();
  expect(document.querySelector("form")?.getAttribute("action")).toBe("/auth/sign-in/social");
  expect(document.querySelector('[name="return"]')?.getAttribute("value")).toBe("/fleet?view=globe");
  expect(document.querySelector("button")?.textContent).toBe("Sign in with GitHub");
});

async function page(id: string) {
  return render(<SignInPage view={(await load(id))!} approve={never} back={`/sign-in/mac/${id}`} />);
}

describe("the lab sign-in page", () => {
  test("asks a signed-out person to sign in first, and comes back to the address", async () => {
    const { document, text } = await page("signed-out");
    expect(document.querySelector("h1")?.textContent).toBe("Lab sign-in");
    const link = [...document.querySelectorAll("a")].find((a) => a.textContent === "Sign in with GitHub");
    expect(link?.getAttribute("href")).toBe("/sign-in?return=%2Fsign-in%2Fmac%2Fsigned-out");
    expect(text).toContain("the GitHub account you ran lab sign-in with");
    // Nothing of the sign-in is shown before labd knows who asks.
    expect(document.querySelector("button")).toBeNull();
  });

  test("shows a Maintainer which Mac, which account and that --replace was asked, before the one Approve", async () => {
    const { document, text } = await page("maintainer");
    const facts = Object.fromEntries(
      [...document.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]),
    );
    expect(facts.Mac).toBe("m2-max");
    expect(facts.Account).toBe("@ravi");
    expect(facts.Handle).toBe("--replace: if m2-max's handle is another account's, @ravi becomes its handle.");
    expect(text).toContain("Waits until 18:14 Brisbane time");
    const buttons = [...document.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Approve"]);
    expect(buttons[0].getAttribute("type")).toBe("submit");
  });

  test("shows a Volunteer their own Mac, and that its handle is kept without --replace", async () => {
    const { document } = await page("volunteer");
    const facts = Object.fromEntries(
      [...document.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]),
    );
    expect(facts.Mac).toBe("vol-air");
    expect(facts.Account).toBe("@grace");
    expect(facts.Handle).toBe("Kept: if vol-air's handle is another account's, nothing is signed in. lab sign-in vol-air --replace takes it.");
  });

  test("tells a person signed in as another account why they may not approve it", async () => {
    const { document, text } = await page("other-account");
    expect(document.querySelector("[role=alert]")?.textContent).toContain(
      "You are signed in as @edith, but lab sign-in was run as @ravi. Sign in as @ravi to approve it.",
    );
    expect(text).not.toContain("m2-max");
    expect(document.querySelector("button")).toBeNull();
  });

  test("says a used or expired address is stale", async () => {
    const { document } = await page("stale");
    expect(document.querySelector("[role=alert]")?.textContent).toContain(
      "That lab sign-in address is stale or used. Run lab sign-in again.",
    );
    expect(document.querySelector("button")).toBeNull();
  });

  test("asks a person whose session ended to sign in again", async () => {
    const { document } = await page("session-ended");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Your session has ended: sign in again.");
    expect([...document.querySelectorAll("a")].some((a) => a.textContent === "Sign in again")).toBe(true);
  });

  test("is the Dark page when labd cannot be reached", async () => {
    const { text } = await page("dark");
    expect(text).toContain("Omarchy Mac Lab cannot be reached right now");
  });

  test("asks a signed-out person to sign in and come back to the address, which still waits", async () => {
    const { document } = await page("session-ended");
    const again = [...document.querySelectorAll("a")].find((a) => a.textContent === "Sign in again");
    expect(again?.getAttribute("href")).toBe("/sign-in?return=%2Fsign-in%2Fmac%2Fsession-ended");
  });

  test("passes axe in every state, and in every way an approval ends", async () => {
    for (const id of ["signed-out", "maintainer", "volunteer", "other-account", "stale", "session-ended", "dark"]) {
      expect(await axeViolations((await page(id)).window), id).toEqual([]);
    }
    for (const id of ["maintainer", "volunteer", "no-lease", "second-approval", "revoked", "role-changed", "replace-needed", "silent-mac", "blocked", "session-cut", "approve-unreachable"]) {
      const { window } = render(
        <>
          <h1>Lab sign-in</h1>
          <ApprovalEnded mac="m2-max" ended={(await approve(id))!} back="/sign-in/mac/x" />
        </>,
      );
      expect(await axeViolations(window), id).toEqual([]);
    }
  });
});

test("the page names its address to no other host", async () => {
  const { metadata } = await import("@/app/(lab)/sign-in/mac/[id]/page");
  expect(metadata.referrer).toBe("no-referrer");
});
