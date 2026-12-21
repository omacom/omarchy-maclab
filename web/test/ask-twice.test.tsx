// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { Ask, type Reply } from "@/components/ask-twice";
import { byText, press, render, type } from "./dom";

const refresh = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace }) }));

afterEach(() => {
  document.body.innerHTML = "";
  refresh.mockClear();
});

test("labd's sentence is asked first, and only the second press confirms", async () => {
  const send = vi.fn(async (confirm: boolean): Promise<Reply> =>
    confirm ? { ok: true, done: true } : { ok: true, confirm: "Block @bob: their sessions end now" },
  );
  const { container } = await render(<Ask label="Block" danger send={send} />);
  await press(byText(container, "button", "Block"));
  expect(send).toHaveBeenCalledWith(false, "");
  expect(container.textContent).toContain("Nothing has changed yet.");
  const armed = byText(container, "button", "Block @bob: their sessions end now");
  expect(document.activeElement).toBe(armed);
  await press(armed);
  expect(send).toHaveBeenLastCalledWith(true, "");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Done.");
  expect(refresh).toHaveBeenCalled();
});

test("a sentence the page states is asked before anything is sent", async () => {
  const send = vi.fn(async (): Promise<Reply> => ({ ok: true, done: true }));
  const { container } = await render(<Ask label="Unblock" sentence="Unblock @bob" send={send} />);
  await press(byText(container, "button", "Unblock"));
  expect(send).not.toHaveBeenCalled();
  await press(byText(container, "button", "Leave it as it is"));
  expect(send).not.toHaveBeenCalled();
  expect(byText(container, "button", "Unblock")).toBeDefined();
});

test("the sentence names the field's value once it holds one", async () => {
  const send = vi.fn(async (): Promise<Reply> => ({ ok: true, done: true }));
  const { container } = await render(
    <Ask label="Decline" sentence="Decline it" valued="Decline it: {value}" field={{ label: "Reason" }} send={send} />,
  );
  await press(byText(container, "button", "Decline"));
  expect(byText(container, "button", "Decline it")).toBeDefined();
  await press(byText(container, "button", "Leave it as it is"));
  await type(byText(container, "input", "Reason"), "no room");
  await press(byText(container, "button", "Decline"));
  expect(byText(container, "button", "Decline it: no room")).toBeDefined();
  expect(send).not.toHaveBeenCalled();
});

test("the second question takes the focus, and leaving it as it is gives it back", async () => {
  const { container } = await render(<Ask label="Unblock" sentence="Unblock @bob" send={async () => ({ ok: true, done: true })} />);
  const button = byText(container, "button", "Unblock");
  button?.focus();
  await press(button);
  expect(document.activeElement).toBe(byText(container, "button", "Unblock @bob"));
  expect(button?.closest("[hidden]")).not.toBeNull();
  await press(byText(container, "button", "Leave it as it is"));
  expect(document.activeElement).toBe(button);
});

test("a required field left blank asks nothing", async () => {
  const send = vi.fn(async (): Promise<Reply> => ({ ok: true, done: true }));
  const { container } = await render(
    <Ask label="Raise cap" valued="Raise it to {value}" field={{ label: "Cap", required: true }} send={send} />,
  );
  await type(byText(container, "input", "Cap"), "   ");
  await press(byText(container, "button", "Raise cap"));
  expect(send).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain("Nothing has changed yet.");
});

test("labd's refusal is said in its own words, on either press", async () => {
  const said = "ada holds no Lease on m2-max: take one with `lab lease m2-max`.";
  const { container } = await render(<Ask label="End Lease" send={async () => ({ ok: false, sentence: said })} />);
  await press(byText(container, "button", "End Lease"));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(said);
  expect(refresh).not.toHaveBeenCalled();

  document.body.innerHTML = "";
  const late = await render(
    <Ask
      label="Revoke"
      send={async (confirm) => (confirm ? { ok: false, sentence: said } : { ok: true, confirm: "Revoke it" })}
    />,
  );
  await press(byText(late.container, "button", "Revoke"));
  await press(byText(late.container, "button", "Revoke it"));
  expect(late.container.querySelector('[role="alert"]')?.textContent).toBe(said);
});

test("the field's value goes with both presses", async () => {
  const send = vi.fn(async (confirm: boolean): Promise<Reply> => (confirm ? { ok: true, done: true } : { ok: true, confirm: "Sure" }));
  const { container } = await render(<Ask label="Block" send={send} field={{ label: "Reason (optional)" }} />);
  await type(byText(container, "input", "Reason (optional)"), "  spam  ");
  await press(byText(container, "button", "Block"));
  await press(byText(container, "button", "Sure"));
  expect(send.mock.calls).toEqual([
    [false, "spam"],
    [true, "spam"],
  ]);
});

test("an account confirmation takes focus and Escape returns to the original action", async () => {
  const { Act } = await import("@/components/act");
  const run = vi.fn(async () => ({ confirm: "End all access now" }));
  const page = await render(<Act label="End all access" run={run} />);
  try {
    const first = () => byText(page.container, "button", "End all access");
    first()?.focus();
    await press(first());
    const armed = byText(page.container, "button", "End all access now")!;
    expect(document.activeElement).toBe(armed);
    const { act } = await import("react");
    await act(async () => { armed.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(first());
    expect(run).toHaveBeenCalledExactlyOnceWith(false);
  } finally {
    page.unmount();
  }
});

test("Forget leaves the opened row after confirmation without refreshing it", async () => {
  const send = async (confirm: boolean): Promise<Reply> =>
    confirm ? { ok: true, done: true, replace: "/people" } : { ok: true, confirm: "Forget now" };
  const { container } = await render(<Ask label="Forget" danger send={send} />);
  await press(byText(container, "button", "Forget"));
  expect(replace).not.toHaveBeenCalled();
  await press(byText(container, "button", "Forget now"));
  expect(replace).toHaveBeenCalledExactlyOnceWith("/people");
  expect(refresh).not.toHaveBeenCalled();
});
