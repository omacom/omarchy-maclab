// @vitest-environment jsdom
import axe from "axe-core";
import { act } from "react";
import { expect, test, vi } from "vitest";
import { Shell } from "@/components/shell/bar";
import { navigation } from "@/lib/shell/navigation";
import { markup, render, press, type } from "./dom";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/status",
  useSearchParams: () => new URLSearchParams(),
}));

// The document here lacks native modal methods. The built-web test
// exercises actual focus trapping and restoration.
Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) {
    this.open = true;
  },
  close(this: HTMLDialogElement) {
    this.open = false;
  },
});

test("the live sign describes updates in the bar and to screen readers", async () => {
  const streams: EventTarget[] = [];
  vi.stubGlobal("EventSource", class extends EventTarget {
    constructor() {
      super();
      streams.push(this);
    }
    close() {}
  });
  const page = await render(<Shell data={{ sections: [], role: "Admin" }} signIn={false}><main /></Shell>);
  const check = (label: string, title: string) => {
    const sign = page.container.querySelector('header [role="status"]');
    expect(sign?.textContent).toBe(label);
    expect(sign?.getAttribute("aria-label")).toBe(label);
    expect(sign?.getAttribute("title")).toBe(title);
  };
  try {
    act(() => { streams[0].dispatchEvent(new Event("open")); });
    check("Live", "This page updates as changes happen.");
    act(() => { streams[0].dispatchEvent(new Event("error")); });
    check("Reconnecting", "Trying to restore live updates. This page may be out of date.");
    await page.rerender(<Shell data={{ sections: [] }} signIn={false}><main /></Shell>);
    check("Updates every minute", "This page checks for changes every minute while you’re viewing it.");
  } finally {
    page.unmount();
    vi.unstubAllGlobals();
  }
});

test("a Volunteer sees the hold, account and only offered pages from the keyboard", async () => {
  const sections = navigation([
    { name: "Fleet", pages: ["/my-macs"] },
    { name: "People & Access", pages: ["/me"] },
  ]);
  const data = {
    sections,
    handle: "grace",
    role: "External volunteer",
    terms: { date: "2026-12-01", sha256: "a".repeat(64) },
  };
  vi.stubGlobal(
    "EventSource",
    class extends EventTarget {
      close() {}
    },
  );
  const page = await render(
    <Shell data={data} signIn>
      <main>
        <h1>Status</h1>
      </main>
    </Shell>,
  );
  const bar = page.container;
  try {
    expect(bar.textContent).toContain("2026-12-01");
    expect(bar.textContent).toContain("until you accept");
    expect(bar.querySelector('a[href="/terms"]')).toBeTruthy();
    expect(bar.querySelector("aside button")?.textContent).toBe("Accept");
    expect(bar.querySelector('a[href="/fleet"]')).toBeNull();
    const check = async () => {
      for (const control of bar.querySelectorAll("button[aria-label], a[aria-label]")) {
        const words = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g)?.join(" ");
        const label = words(control.textContent);
        if (label) expect(" " + words(control.getAttribute("aria-label")!) + " ").toContain(" " + label + " ");
      }
      await act(async () => {
        const result = await axe.run(bar, { rules: { "color-contrast": { enabled: false } } });
        expect(result.violations.map((v) => v.id)).toEqual([]);
      });
    };
    await check();
    await press(bar.querySelector('button[aria-label^="Account"]'));
    expect(bar.querySelector("dialog form")?.getAttribute("action")).toBe("/auth/sign-out");
    await check();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
    });
    await type(bar.querySelector("input"), "mac");
    expect(bar.querySelector("dialog a")?.textContent).toBe("My Macs");
    await check();
  } finally {
    page.unmount();
    vi.unstubAllGlobals();
  }
});

test("a section can register an offered action for its lifetime", async () => {
  const { useCommand } = await import("@/components/shell/commands");
  const run = vi.fn();
  function Section() {
    useCommand({ label: "Open table", run });
    return <main>Table</main>;
  }
  const page = await render(
    <Shell data={{ sections: [] }} signIn={false}>
      <Section />
    </Shell>,
  );
  try {
    await press(page.container.querySelector('button[aria-label="Search ⌘ K"]'));
    await type(page.container.querySelector("input"), "table");
    await press(page.container.querySelector("dialog button[data-command]"));
    expect(run).toHaveBeenCalledOnce();
    expect(page.container.querySelector("dialog")).toBeNull();
  } finally {
    page.unmount();
  }
});

test("Escape closes a search with text and returns focus to its trigger", async () => {
  const page = await render(
    <Shell data={{ sections: [] }} signIn={false}>
      <main>Home</main>
    </Shell>,
  );
  try {
    const trigger = page.container.querySelector<HTMLButtonElement>('button[aria-label="Search ⌘ K"]')!;
    trigger.focus();
    await press(trigger);
    const input = page.container.querySelector("input")!;
    expect(document.activeElement).toBe(input);
    await type(input, "home");
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(page.container.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  } finally {
    page.unmount();
  }
});

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/labd/client", () => ({ callLabd: vi.fn() }));

test("Accept sends the displayed sha256 and asks for fresh terms on refusal", async () => {
  const { callLabd } = await import("@/lib/labd/client");
  const sentence = "The lab's terms changed again, so read the new terms before accepting.";
  vi.mocked(callLabd).mockResolvedValueOnce({
    ok: false,
    refusal: { kind: "refused", status: 409, sentence, passRefused: false },
  });
  const banner = (sha256: string) => (
    <Shell data={{ sections: [], terms: { date: "2026-12-01", sha256 } }} signIn>
      <main>Status</main>
    </Shell>
  );
  const page = await render(banner("a".repeat(64)));
  try {
    router.refresh.mockClear();
    await press(page.container.querySelector("aside button"));
    expect(callLabd).toHaveBeenCalledWith(expect.anything(), "POST /api/my-macs/accept-terms",
      { body: { accept_terms: "a".repeat(64) } }, expect.anything());
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(sentence);
    expect(router.refresh).toHaveBeenCalledOnce();
    await page.rerender(banner("b".repeat(64)));
    expect(page.container.querySelector("aside")?.textContent).toContain("b".repeat(64));
    vi.mocked(callLabd).mockResolvedValueOnce({ ok: true, status: 200, data: { done: true } });
    await press(page.container.querySelector("aside button"));
    expect(callLabd).toHaveBeenLastCalledWith(expect.anything(), "POST /api/my-macs/accept-terms",
      { body: { accept_terms: "b".repeat(64) } }, expect.anything());
  } finally {
    page.unmount();
  }
});

test("search reaches offered controls without submitting a form or exposing a refusal", async () => {
  const submit = vi.fn();
  const page = await render(
    <Shell data={{ sections: [] }} signIn={false}>
      <main>
        <button disabled>Promote</button>
        <button aria-disabled="true">Cancel</button>
        <div hidden><button>Block</button></div>
        <form onSubmit={submit}><button aria-label="Record qualified for this Release">Record qualified</button></form>
      </main>
    </Shell>,
  );
  try {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true }));
    });
    const choices = page.container.querySelectorAll("dialog [data-command]");
    expect([...choices].map(c => c.textContent)).toEqual(["Record qualified for this Release"]);
    await press(choices[0]);
    expect(document.activeElement).toBe(page.container.querySelector("main form button"));
    expect(submit).not.toHaveBeenCalled();
  } finally {
    page.unmount();
  }
});

test("row shortcuts are ready only once the first links can move focus", async () => {
  const { KeyRows } = await import("@/components/key-rows");
  const rows = (
    <KeyRows>
      <table><tbody>
        <tr><td><a href="/fleet?mac=m1-pro">m1-pro</a></td></tr>
        <tr><td><a href="/fleet?mac=vol-air">vol-air</a></td></tr>
      </tbody></table>
    </KeyRows>
  );
  expect(markup(rows)).not.toContain("data-keys-ready");
  const page = await render(rows);
  try {
    const [first, second] = page.container.querySelectorAll<HTMLAnchorElement>("[data-keys-ready] a");
    first.focus();
    first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(second);
    second.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(first);
  } finally {
    page.unmount();
  }
});

test("a table has its own tab stop and row shortcuts leave the editor's keys alone", async () => {
  const { KeyRows } = await import("@/components/key-rows");
  const { Table } = await import("@/components/ui/table");
  const page = await render(
    <KeyRows>
      <Table>
        <tbody>
          <tr><td><input aria-label="Hours" /></td></tr>
          <tr><td><button>Open job</button></td></tr>
        </tbody>
      </Table>
    </KeyRows>,
  );
  try {
    const field = page.container.querySelector("input")!;
    field.focus();
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(field);
    expect(page.container.querySelector("table")?.parentElement?.tabIndex).toBe(0);
  } finally {
    page.unmount();
  }
});

test("a page refresh removes a withdrawn action from open search", async () => {
  const view = (disabled: boolean) => (
    <Shell data={{ sections: [] }} signIn={false}>
      <main><button disabled={disabled}>Promote</button></main>
    </Shell>
  );
  const page = await render(view(false));
  try {
    await press(page.container.querySelector('button[aria-label="Search ⌘ K"]'));
    expect(page.container.querySelector("dialog [data-command]")?.textContent).toBe("Promote");
    await page.rerender(view(true));
    expect(page.container.querySelector("dialog [data-command]")).toBeNull();
  } finally {
    page.unmount();
  }
});

test("open Search follows the changed terms banner without rescanning on typing", async () => {
  const terms = { date: "2026-12-01", sha256: "a".repeat(64) };
  const view = (changed: boolean) => (
    <Shell data={{ sections: [], terms: changed ? terms : undefined }} signIn={false}>
      <main><button>Promote</button></main>
    </Shell>
  );
  const page = await render(view(true));
  const visible = vi.fn(() => true);
  const choices = () => [...page.container.querySelectorAll("dialog [data-command]")].map(c => c.textContent);
  try {
    Object.assign(page.container.querySelector("main button")!, { checkVisibility: visible });
    await press(page.container.querySelector('button[aria-label="Search ⌘ K"]'));
    expect(choices()).toContain("Accept");
    visible.mockClear();
    await type(page.container.querySelector("input"), "accept");
    expect(visible).not.toHaveBeenCalled();
    await page.rerender(view(false));
    expect(choices()).toEqual([]);
    await page.rerender(view(true));
    expect(choices()).toEqual(["Accept"]);
    await press(page.container.querySelector("dialog [data-command]"));
    expect(document.activeElement).toBe(page.container.querySelector("aside button"));
  } finally {
    page.unmount();
  }
});
