// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { button, check, passesAxe, press, pushed, refreshed, render, text, type } from "@/test/render";
import { type LendActions, LendConfirmView, LendView } from "./lend";
import type { Lend, LendConfirm } from "./types";

const fixture = <T,>(name: string): T =>
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "test", "fixtures", "lend", `${name}.json`), "utf8"));

const sha = "95acc62011fc090b81380fb1fc68c514b888ac3558e97b37d652f5b1481c71b7";

function labd(): LendActions & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    requestToLend: vi.fn(async (...a: unknown[]) => {
      calls.push(["request", ...a]);
      return { done: true };
    }),
    withdraw: vi.fn(async (confirm: boolean) => {
      calls.push(["withdraw", confirm]);
      return confirm ? { done: true } : { confirm: "Withdraw: your Request to lend is taken back" };
    }),
    checkCode: vi.fn(async (code: string) => {
      calls.push(["code", code]);
      if (code === "ABCD-2345")
        return { lend: { code, model_id: "j413", model_name: "MacBook Air (M2, 2022)", name: "", replacing_handle: "", replacing_account_id: 0, replacing_signed_at: 0 } };
      if (code === "EFGH-2345")
        return { lend: { code, model_id: "j413", model_name: "MacBook Air (M2, 2022)", name: "desk-air", replacing_handle: "ravi", replacing_account_id: 41, replacing_signed_at: 17 } };
      if (code === "NEED-2345") return { request: { model_id: "j413", model_name: "MacBook Air (M2, 2022)", waiting: null, declined: null } };
      return { refused: "No Mac waits with that code." };
    }),
    approve: vi.fn(async (body) => {
      calls.push(["approve", body]);
      return { done: `Confirmed for ${body.name}. Return to your terminal.`, my_macs: true };
    }),
    cancel: vi.fn(async (code: string) => {
      calls.push(["cancel", code]);
      return { done: "Cancelled. Nothing was changed on the Mac.", my_macs: false };
    }),
  };
}

describe("Lend a Mac", () => {
  test("signed out, gives the install line labd serves and a way to sign in", async () => {
    render(<LendView data={fixture<Lend>("signed-out")} actions={labd()} />);
    const lines = [...document.querySelectorAll("#lend code")].map((c) => c.textContent);
    expect(lines).toContain("curl -fsSL https://lab.example.test/install/lab | bash");
    expect(document.querySelector("a[href^='/sign-in']")).not.toBeNull();
    expect(document.querySelector("form")).toBeNull();
    expect(text()).toContain("This Mac is for testing");
    expect(text()).toContain("2026-11-17");
    // What labd's page tells a person before they lend, told here too.
    expect(text()).toContain("A test kernel has full control of the machine, files included.");
    expect(text()).toContain("posted to the Lab group on Signal");
    expect(text()).toContain("A Mac that is in another lab");
    await passesAxe();
  });

  test("with leave, counts the Macs against the cap and gives the install line", async () => {
    render(<LendView data={fixture<Lend>("leave")} actions={labd()} />);
    expect(text(document.getElementById("lend")!)).toContain("2 of 5");
    expect(text(document.getElementById("lend")!)).toContain("curl -fsSL https://lab.example.test/install/lab | bash");
    expect(document.querySelector("a[href='/lend/confirm']")).not.toBeNull();
    await passesAxe();
  });

  test("at the cap, gives no install line", async () => {
    render(<LendView data={fixture<Lend>("at-cap")} actions={labd()} />);
    expect(text()).toContain("You lend 5 Macs, which is your cap");
    expect(text()).not.toContain("curl -fsSL");
    await passesAxe();
  });

  test("a Maintainer has no cap", async () => {
    render(<LendView data={fixture<Lend>("maintainer")} actions={labd()} />);
    expect(text()).toContain("A Maintainer has no cap.");
    await passesAxe();
  });

  test("without leave, sends a Request to lend", async () => {
    const lab = labd();
    render(<LendView data={fixture<Lend>("no-leave")} actions={lab} />);
    await type(document.querySelector<HTMLSelectElement>("select[name=model]")!, "j413");
    await type(document.querySelector<HTMLInputElement>("input[name=note]")!, "a spare Air");
    await press(button("Send a Request to lend"));
    expect(lab.calls).toEqual([["request", "j413", "a spare Air", ""]]);
    expect(refreshed).toHaveBeenCalled();
    await passesAxe();
  });

  test("declined, says why and asks again", async () => {
    render(<LendView data={fixture<Lend>("declined")} actions={labd()} />);
    expect(text()).toContain("We have enough of this model for now.");
    expect(button("Ask again")).toBeTruthy();
    await passesAxe();
  });

  test("a waiting request is withdrawn after a second press", async () => {
    const lab = labd();
    render(<LendView data={fixture<Lend>("waiting")} actions={lab} />);
    expect(text()).toContain("Waiting since 2026-12-18 10:04 UTC");
    await press(button("Withdraw"));
    await press(button("Withdraw: your Request to lend is taken back"));
    expect(lab.calls).toEqual([
      ["withdraw", false],
      ["withdraw", true],
    ]);
    await passesAxe();
  });
});

describe("confirming a Mac to lend", () => {
  const enter = async (code: string) => {
    await type(document.querySelector<HTMLInputElement>("input[name=code]")!, code);
    await press(button("Continue"));
  };

  test("records the same acceptance as today: the terms' SHA-256, with the Mac's name and code", async () => {
    const lab = labd();
    render(<LendConfirmView data={fixture<LendConfirm>("confirm")} actions={lab} />);
    await passesAxe();
    await enter("ABCD-2345");
    expect(text()).toContain("Confirming lends MacBook Air (M2, 2022) (code ABCD-2345) as a Volunteer's Mac under @grace");
    expect(text()).toContain("This Mac is for testing");
    const accept = button("Accept terms and lend this Mac");
    expect(accept.disabled).toBe(true);
    await type(document.querySelector<HTMLInputElement>("input[name=name]")!, "study-air");
    await check(document.querySelector<HTMLInputElement>("input[name=accept_terms]")!);
    expect(accept.disabled).toBe(false);
    await passesAxe();
    await press(accept);
    expect(lab.calls.at(-1)).toEqual(["approve", { code: "ABCD-2345", name: "study-air", accept_terms: sha }]);
    expect(text()).toContain("Confirmed for study-air. Return to your terminal.");
    expect(document.querySelector("a[href='/my-macs']")).not.toBeNull();
  });

  test("a Mac signed in as another account is replaced only when that is ticked too", async () => {
    const lab = labd();
    render(<LendConfirmView data={fixture<LendConfirm>("confirm")} actions={lab} />);
    await enter("EFGH-2345");
    expect(text()).toContain("This Mac is currently signed in as @ravi");
    await check(document.querySelector<HTMLInputElement>("input[name=accept_terms]")!);
    expect(button("Accept terms and lend this Mac").disabled).toBe(true);
    await check(document.querySelector<HTMLInputElement>("input[name=replace_signin]")!);
    await press(button("Accept terms and lend this Mac"));
    expect(lab.calls.at(-1)).toEqual([
      "approve",
      { code: "EFGH-2345", name: "desk-air", accept_terms: sha, replace_signin: "yes", replace_account_id: 41, replace_signed_at: 17 },
    ]);
  });

  test("Cancel changes nothing on the Mac and says so", async () => {
    const lab = labd();
    render(<LendConfirmView data={fixture<LendConfirm>("confirm")} actions={lab} />);
    await enter("ABCD-2345");
    await press(button("Cancel"));
    expect(lab.calls.at(-1)).toEqual(["cancel", "ABCD-2345"]);
    expect(text()).toContain("Cancelled. Nothing was changed on the Mac.");
    await passesAxe();
  });

  test("without leave, the code opens a Request to lend for that Mac's model", async () => {
    const lab = labd();
    render(<LendConfirmView data={fixture<LendConfirm>("confirm")} actions={lab} />);
    await enter("NEED-2345");
    expect(text()).toContain("MacBook Air (M2, 2022)");
    await press(button("Send a Request to lend"));
    expect(lab.calls.at(-1)).toEqual(["request", "j413", "", ""]);
    // Answered on Lend a Mac, where the request now waits.
    expect(pushed).toHaveBeenCalledWith("/lend");
  });

  test("a wrong code is said in labd's words", async () => {
    render(<LendConfirmView data={fixture<LendConfirm>("confirm")} actions={labd()} />);
    await enter("ZZZZ-9999");
    expect(document.querySelector("[role=alert]")?.textContent).toBe("No Mac waits with that code.");
    await passesAxe();
  });

  test("in Preview, takes no code", async () => {
    render(<LendConfirmView data={fixture<LendConfirm>("confirm-preview")} actions={labd()} />);
    expect(document.querySelector("input[name=code]")).toBeNull();
    await passesAxe();
  });
});
