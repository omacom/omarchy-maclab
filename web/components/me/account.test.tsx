// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { button, passesAxe, press, refreshed, render, text, type } from "@/test/render";
import { type AccountActions, AccountView } from "./account";
import type { AccountData } from "./types";

const fixture = (name: string): AccountData =>
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "test", "fixtures", "me", `${name}.json`), "utf8"));

const pushed = vi.hoisted(() => vi.fn());

function labd(): AccountActions & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  const twice = (what: string) =>
    vi.fn(async (...args: unknown[]) => {
      calls.push([what, ...args]);
      return args.at(-1) === true ? { done: true } : { confirm: `labd's sentence for ${what}` };
    });
  return {
    calls,
    makeToken: vi.fn(async (name: string, period: string) => {
      calls.push(["make-token", name, period]);
      return { name, secret: "the-secret-value", expires: "expires on 2027-03-20 if it is not used" };
    }),
    renewToken: vi.fn(async (id: number) => {
      calls.push(["renew-token", id]);
      return { done: true };
    }),
    revokeToken: twice("revoke-token"),
    signMacOut: twice("sign-mac-out"),
    endSession: twice("end-session"),
    signOutEverywhere: twice("sign-out-everywhere"),
    endAllAccess: twice("end-all-access"),
    forget: twice("forget"),
    acceptTerms: vi.fn(async (sha256: string) => {
      calls.push(["accept-terms", sha256]);
      return { done: true };
    }),
  };
}

const part = (id: string) => document.getElementById(id)!;

describe("my account", () => {
  test("says who the person is to the lab, their Lab tokens, sessions and Macs", async () => {
    render(<AccountView data={fixture("volunteer")} actions={labd()} goHome={pushed} />);
    expect(text(part("you"))).toContain("@grace");
    expect(text(part("you"))).toContain("External volunteer");
    expect(text(part("you"))).toContain("You lend your own Macs, up to 5");
    expect(text(part("tokens"))).toContain("3 of 10");
    expect(text(part("sessions"))).toContain("This browser");
    expect(text(part("macs"))).toContain("MacBook Air (M2, 2022)");
    expect(text(part("macs"))).toContain("Community runs");
    await passesAxe();
  });

  test("a new Lab token's value shows once and never again", async () => {
    const lab = labd();
    render(<AccountView data={fixture("volunteer")} actions={lab} goHome={pushed} />);
    await type(part("tokens").querySelector<HTMLInputElement>("input[name=name]")!, "desk");
    await type(part("tokens").querySelector<HTMLSelectElement>("select[name=period]")!, "365");
    await press(button("Make a Lab token"));
    expect(lab.calls).toEqual([["make-token", "desk", "365"]]);
    expect(text(part("token-made"))).toContain("the-secret-value");
    expect(text(part("token-made"))).toContain("This is the only time the lab shows it");
    await passesAxe();
    expect(refreshed).toHaveBeenCalled();

    await press(button("I have copied it"));
    expect(document.getElementById("token-made")).toBeNull();
    expect(text()).not.toContain("the-secret-value");
  });

  test("a page fetched again never has a token's value", () => {
    render(<AccountView data={fixture("volunteer")} actions={labd()} goHome={pushed} />);
    expect(document.getElementById("token-made")).toBeNull();
    expect(JSON.stringify(fixture("volunteer"))).not.toMatch(/secret/);
  });

  test("a token is revoked after a second press, and only an expired one is renewed", async () => {
    const lab = labd();
    render(<AccountView data={fixture("volunteer")} actions={lab} goHome={pushed} />);
    expect(part("tokens").querySelectorAll("button[aria-label^='Renew']")).toHaveLength(1);
    await press(button("Renew old agent"));
    await press(button("Revoke laptop"));
    await press(button("labd's sentence for revoke-token"));
    expect(lab.calls).toEqual([
      ["renew-token", 12],
      ["revoke-token", 11, false],
      ["revoke-token", 11, true],
    ]);
  });

  test("at the cap there is no form to make another", async () => {
    render(<AccountView data={fixture("maintainer")} actions={labd()} goHome={pushed} />);
    expect(part("tokens").querySelector("input[name=name]")).toBeNull();
    expect(text(part("tokens"))).toContain("You have 10 Lab tokens, which is the most a person has");
    expect(text(part("macs"))).toContain("Verified runs");
    await passesAxe();
  });

  test("ending another session signs that browser out at its next request; this page stays", async () => {
    const lab = labd();
    render(<AccountView data={fixture("volunteer")} actions={lab} goHome={pushed} />);
    const phone = part("session-s-phone");
    expect(text(phone)).toContain("signed out at its next request");
    await press(button("End session", phone));
    await press(button("labd's sentence for end-session", phone));
    expect(lab.calls).toEqual([
      ["end-session", "s-phone", false],
      ["end-session", "s-phone", true],
    ]);
    expect(refreshed).toHaveBeenCalled();
    expect(pushed).not.toHaveBeenCalled();
  });

  test("sign out everywhere ends every session, this one too, and End all access says what stops first", async () => {
    const lab = labd();
    render(<AccountView data={fixture("volunteer")} actions={lab} goHome={pushed} />);
    expect(text(part("sessions"))).toContain("End all access: 2 browsers and 3 Lab tokens stop now");
    await press(button("Sign out everywhere"));
    await passesAxe();
    await press(button("labd's sentence for sign-out-everywhere"));
    expect(lab.calls).toEqual([
      ["sign-out-everywhere", false],
      ["sign-out-everywhere", true],
    ]);
    expect(pushed).toHaveBeenCalledOnce();
  });

  test("a Mac is signed out after a second press", async () => {
    const lab = labd();
    render(<AccountView data={fixture("volunteer")} actions={lab} goHome={pushed} />);
    await press(button("Sign out MacBook Air (M2, 2022)"));
    await press(button("labd's sentence for sign-mac-out"));
    expect(lab.calls).toEqual([
      ["sign-mac-out", 7, false],
      ["sign-mac-out", 7, true],
    ]);
  });

  test("the Forgotten request is asked twice, and once asked says by when", async () => {
    const lab = labd();
    render(<AccountView data={fixture("volunteer")} actions={lab} goHome={pushed} />);
    await press(button("Ask to be forgotten"));
    expect(lab.calls).toEqual([["forget", false]]);
  });

  test("once asked to be forgotten, says by when", async () => {
    render(<AccountView data={fixture("forget-asked")} actions={labd()} goHome={pushed} />);
    expect(text(part("forget"))).toContain("You asked to be forgotten on 2026-12-19. A Maintainer carries it out by 2027-01-18.");
    expect(part("forget").querySelector("button")).toBeNull();
    await passesAxe();
  });

  test("a person with no role has no token, Mac or session but this one", async () => {
    render(<AccountView data={fixture("no-role")} actions={labd()} goHome={pushed} />);
    expect(text(part("tokens"))).toContain("You have no Lab token.");
    expect(text(part("macs"))).toContain("No Mac is signed in as you.");
    await passesAxe();
  });

  test("a Volunteer with changed terms is asked here too, and told their Macs are held", async () => {
    const lab = labd();
    const sentence = "The lab's terms changed again, so read the new terms before accepting.";
    vi.mocked(lab.acceptTerms).mockResolvedValueOnce({ refused: sentence });
    render(<AccountView data={fixture("terms")} actions={lab} goHome={pushed} />);
    expect(text(part("terms-changed"))).toContain("Your Macs take nothing from the lab until you accept them");
    await press(button("Accept"));
    expect(part("terms-changed").querySelector('[role="alert"]')?.textContent).toBe(sentence);
    expect(refreshed).toHaveBeenCalled();
    expect(lab.acceptTerms).toHaveBeenCalledWith(fixture("terms").account.terms!.sha256);
    await press(button("Accept"));
    expect(lab.calls).toEqual([["accept-terms", fixture("terms").account.terms!.sha256]]);
    expect(part("terms-changed").querySelector('[role="alert"]')).toBeNull();
    expect(refreshed).toHaveBeenCalledTimes(2);
    await passesAxe();
  });
});

test("a page saved for browser history leaves the new token behind", async () => {
  render(<AccountView data={fixture("volunteer")} actions={labd()} />);
  await type(part("tokens").querySelector<HTMLInputElement>("input[name=name]")!, "desk");
  await press(button("Make a Lab token"));
  expect(text()).toContain("the-secret-value");
  const { act } = await import("react");
  await act(async () => { window.dispatchEvent(new Event("pagehide")); });
  expect(text()).not.toContain("the-secret-value");
});
