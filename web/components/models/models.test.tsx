// @vitest-environment jsdom
import { act, useState } from "react";
import { expect, test, vi } from "vitest";
import { byText, click, render } from "@/test/pages/render";
import { Models } from "./models";
import { progress, rowsFor, selection, type Board, type Point, type Release } from "./support";

vi.mock("next/link", async () => ({ default: (await import("@/test/pages/mocks")).Link }));

const point = (day: string, id: string, state: string): Point => ({
  Day: day, Reports: 1, Verified: 1, Latest: id,
  Evidence: [{ Feature: "gpu", State: state, Verified: true, Tentative: "", Sources: [id], Measurement: "" }],
});
const first = point("2026-11-15", "a", "works");
const later = point("2026-12-21", "b", "regression");
later.Reports = 2;
later.Evidence!.push({ Feature: "deep", State: "logged", Verified: true, Tentative: "", Sources: ["b"], Measurement: "80 s" });
const laptop: Board = {
  Board: "j314s", Bin: "mixed", Name: "MacBook Pro (14-inch, M1 Pro, 2021)", SoC: "t6000", ReferenceSince: "",
  Runs: [first, later].map(p => ({ ID: p.Latest, Kernel: "linux-" + p.Latest, Package: p.Latest, Verified: true, Tool: "1", Omarchy: "4", Day: p.Day })),
  History: [first, later], Packages: [{ Kernel: "linux-a", Version: "a", History: [first] }],
};
const gap = { ...laptop, Board: "j316s", Bin: "full", Name: "MacBook Pro (16-inch, M1 Pro, 2021)", Runs: [], History: [], Packages: [] };
const desktop = { ...gap, Board: "j274", Name: "Mac mini (M1, 2020)" };
const stable: Release = {
  Channel: "stable", Version: "a", Kernel: "linux-a", Checked: "2026-12-30", SHA256: "example", Aura: "1.0.0b21.3-1", StartupRules: true, Stale: false,
  Trees: [
    { Board: "j314s", Model: laptop.Name, SoC: "t6000", GPU: "disabled", Display: "startup", DisplayEndpoint: "panel", WiFi: "", Sleep: "listed" },
    { Board: "j316s", Model: gap.Name, SoC: "t6000", GPU: "startup-14", Display: "startup-hdmi", WiFi: "listed", Sleep: "disabled" },
  ],
};
const models = [laptop, gap, desktop];
const today = "2026-12-30";

test("the timeline counts MacBooks once and can go down after a regression", () => {
  const rows = rowsFor(models, "all");
  expect(progress(rows, "gpu", today).map(p => p.count)).toEqual([1, 0, 0]);
  expect(progress(rows, "deep", today).map(p => p.count)).toEqual([0, 1, 1]);
  expect(progress(rows, "reports", today).map(p => p.count)).toEqual([1, 1, 1]);
});

test("Kernel opens on Edge with neutral package marks and a collapsed Time Machine", async () => {
  const edge = { ...stable, Channel: "edge" };
  const root = await render(<Models models={models} today={today} releases={[edge]} agreement={2} initial={{}} />);
  const button = (label: string) => byText(root, "button", label);
  expect(root.textContent).not.toMatch(/No reports/);
  expect(button("Kernel")?.getAttribute("aria-pressed")).toBe("true");
  const channel = root.querySelector<HTMLSelectElement>('[aria-label="Kernel channel"]')!;
  expect(channel.value).toBe("edge");
  expect(root.querySelector('#model-j314s [data-state="listed"]')?.textContent).toBe("○");
  expect(root.querySelector('#model-j314s [data-state="startup"]')?.textContent).toBe("↗");
  expect(root.querySelector('#model-j314s [data-state="startup"]')?.getAttribute("aria-label")).toContain("Display controller · May enable at startup · Built-in panel · Off in package");
  expect(root.querySelector('#model-j316s [data-state="startup-14"]')?.textContent).toBe("↗");
  expect(root.querySelector('#model-j316s [data-state="startup-14"]')?.getAttribute("aria-label")).toContain("Requires supported 14.8.3 firmware");
  expect(root.querySelector('#model-j316s [data-state="startup-hdmi"]')?.textContent).toBe("↗");
  expect(root.querySelector('#model-j316s [data-state="startup-hdmi"]')?.getAttribute("aria-label")).toContain("Requires active HDMI scanout at boot");
  expect(root.querySelector('#model-j314s [data-state="disabled"]')?.textContent).toBe("Off");
  expect(root.querySelector('#model-j314s [data-state="absent"]')?.textContent).toBe("–");
  expect(root.textContent).toContain("Arrows show possible startup changes");
  expect(root.textContent).toContain("May enable at startup");
  expect(root.querySelector('[data-state="startup-14"]')?.getAttribute("aria-label")).toContain("Conditional startup");
  expect(root.textContent).toContain("Sleep controller");
  expect(root.querySelector('#model-j314s [data-state="listed"]')?.getAttribute("aria-label")).toContain("sleep depth and wake require separate tests");
  expect(root.textContent).toContain("Off in package");
  expect(button("Time Machine")?.getAttribute("aria-expanded")).toBe("false");
  expect(root.querySelector('input[type="range"]')).toBeNull();
  await click(button("Testing"));
  expect(channel.value).toBe("all");
  expect(selection(Object.fromEntries(new URLSearchParams(location.search))).kernel).toBe(false);
  await click(button("Kernel"));
  expect(channel.value).toBe("edge");
  expect(selection(Object.fromEntries(new URLSearchParams(location.search))).kernel).toBe(true);
});

test("testing defaults to all kernels, keeps gaps and restores model evidence as of a date", async () => {
  const root = await render(<Models signedIn models={models} today={today} releases={[stable]} agreement={2} initial={{}} />);
  const button = (label: string | RegExp) => byText(root, "button", label);
  const box = root.querySelector<HTMLSelectElement>('[aria-label="Kernel channel"]')!;
  await click(button("Testing"));
  expect(box.value).toBe("all");
  expect(root.querySelectorAll("[data-board]")).toHaveLength(2);
  expect(root.querySelector("#model-j316s")?.textContent).toContain("No Omarchy report");
  await click(button(/No reports/));
  expect(root.querySelectorAll("[data-board]")).toHaveLength(1);
  await click(button(/Show all/));
  await click(root.querySelector('input[type="checkbox"]'));
  expect(root.textContent).toContain("Clamshell");
  await click(root.querySelector("#model-j314s button"));
  expect(root.textContent).toContain("80 s");
  await click(button("Time Machine"));
  expect(root.querySelector('input[type="range"]')).toBeTruthy();
  await click(root.querySelector('[aria-label="Earlier report day"]'));
  await click(root.querySelector('[aria-label="Earlier report day"]'));
  expect(root.textContent).not.toContain("80 s");
  expect(root.querySelector('a[href="/results/reports/a"]')).toBeTruthy();
  expect(location.search).toContain("date=2026-11-15");
  await click(button(/Time Machine/));
  expect(button(/Time Machine/)?.getAttribute("aria-expanded")).toBe("false");
  expect(button(/Time Machine/)?.textContent).toContain("15 Nov 2026");
  expect(root.querySelector('input[type="range"]')).toBeNull();
  expect(root.textContent).not.toContain("80 s");
  await click(button(/Time Machine/));
  await click(button("Back to latest"));
  await click(button(/Desktops/));
  expect(root.querySelectorAll("[data-board]")).toHaveLength(3);
  await act(async () => { box.value = "stable"; box.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(root.textContent).toContain("linux-aurora a");
  expect(root.textContent).not.toContain("linux-b");
  await click(button("Kernel"));
  expect(root.querySelector('#model-j314s [data-state="disabled"]')).toBeTruthy();
  expect(root.querySelector('#model-j314s [data-state="works"]')).toBeTruthy();
  await act(async () => { box.value = "edge"; box.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(root.textContent).toContain("Edge package data is unavailable");
  expect(root.textContent).not.toContain("linux-a");
  expect(root.textContent).not.toContain("No matching board file");
  expect(root.textContent).not.toContain("No matching Omarchy test");
  expect(root.textContent).toContain("Select All kernels");
});

test("chip badges describe boards, and evidence and build details open on demand", async () => {
  const binned = { ...gap, Bin: "binned", Board: "j514m", Name: "MacBook Pro (14-inch, M3 Max, 2023)" };
  const root = await render(<Models models={[...models, binned]} today={today} releases={[stable]} agreement={2}
    initial={{ view: "testing", board: "j314s" }} />);
  expect(root.querySelector('#model-j314s [data-bin="mixed"]')?.getAttribute("title")).toMatch(/both binned and full-core/);
  expect(root.querySelector('#model-j514m [data-bin="binned"]')?.textContent).toBe("B");
  expect(root.querySelector('#model-j316s [data-bin]')).toBeNull();
  const deep = root.querySelector<HTMLElement>('summary[title^="Deep sleep"]')!;
  expect(deep.title).toContain("80 s");
  expect(deep.closest("details")!.open).toBe(false);
  await click(deep);
  expect(deep.closest("details")!.open).toBe(true);
  expect(deep.closest("details")!.querySelector('a[href="/results/reports/b"]')).toBeTruthy();
  const build = byText(root, "summary", "Board and latest build")!;
  expect(build.closest("details")!.open).toBe(false);
  await click(build);
  expect(build.closest("details")!.open).toBe(true);
  expect(build.closest("details")!.textContent).toContain("linux-b");
});

test("only Extended Testing splits core pairs, preserves row links and counts real gaps", async () => {
  const shared: Board = {
    ...laptop,
    Runs: laptop.Runs!.map(r => r.ID === "a" ? { ...r, CPUCores: 8, GPUCores: 14, CPUSource: "frequency-scaling", GPUSource: "catalogue" } : r),
    Configurations: [
      { Bin: "binned", CPUCores: 8, GPUCores: 14, History: [first], Packages: laptop.Packages },
      { Bin: "binned", CPUCores: 10, GPUCores: 14, History: null, Packages: null },
      { Bin: "full", CPUCores: 10, GPUCores: 16, History: null, Packages: null },
      { Bin: "unknown", History: [{ ...later, Reports: 1 }], Packages: null },
    ],
  };
  const root = await render(<Models signedIn models={[shared]} today={today} releases={[stable]} agreement={2}
    initial={{ view: "testing", extended: "1", board: "j314s", config: "8-14" }} />);
  const rows = () => [...root.querySelectorAll("[data-board]")].map(el => el.getAttribute("data-config"));
  expect(rows()).toEqual(["8-14", "10-14", "10-16", "unknown"]);
  expect(root.textContent).toContain("3 configurations");
  await click(byText(root, "button", "Time Machine"));
  const timeline = () => root.querySelector('input[type="range"]')!.getAttribute("aria-valuetext");
  expect(timeline()).toContain("1 of 1 MacBooks");
  await click(root.querySelector('[aria-label="Earlier report day"]'));
  await click(root.querySelector('[aria-label="Earlier report day"]'));
  expect(rows()).not.toContain("unknown");
  expect(timeline()).toContain("1 of 1 MacBooks");
  await click(byText(root, "button", "Back to latest"));
  expect(root.textContent).toContain("1 report has an unknown configuration");
  expect(root.textContent).toContain("8 CPU · 14 GPU");
  const details = byText(root, "summary", "Board and latest build")!.closest("details")!;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain("8 CPU (frequency check) · 14 GPU (inferred from catalogue)");
  expect(root.querySelector('[data-config="8-14"] [data-state="works"]')).toBeTruthy();
  expect(root.querySelector('[data-config="unknown"] [data-state="regression"]')).toBeTruthy();
  expect(root.querySelector('[data-config="10-16"]')?.textContent).toContain("Untested");
  await click(root.querySelector('[data-config="10-16"] button'));
  expect(location.search).toContain("config=10-16");
  expect(root.querySelectorAll("[data-open=true]")).toHaveLength(1);
  await click(byText(root, "button", /No reports 2/));
  expect(rows()).toEqual(["10-14", "10-16"]);
  await click(byText(root, "button", /Show all/));
  const channel = root.querySelector<HTMLSelectElement>('[aria-label="Kernel channel"]')!;
  await act(async () => { channel.value = "stable"; channel.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(rows()).toEqual(["8-14", "10-14", "10-16"]);
  await click(byText(root, "button", "Kernel"));
  expect(rows()).toHaveLength(1);
  expect(location.search).not.toContain("config=");
  await click(byText(root, "button", "Testing"));
  await click(root.querySelector('input[type="checkbox"]'));
  expect(rows()).toHaveLength(1);
});

test("a legacy report stays unmatched even when it is the entire board history", async () => {
  const legacy: Board = { ...laptop, Configurations: [
    { Bin: "full", CPUCores: 10, GPUCores: 16, History: null, Packages: null },
    { Bin: "unknown", BoardHistory: true, History: null, Packages: null },
  ] };
  const root = await render(<Models models={[legacy]} today={today} releases={[]} agreement={2}
    initial={{ view: "testing", extended: "1", date: "2026-11-15" }} />);
  expect(root.querySelector('[data-config="unknown"] [data-state="works"]')).toBeTruthy();
  expect(root.querySelector('[data-config="10-16"] [data-state]')).toBeNull();
  expect(root.textContent).not.toContain("Regression ·");
});

test("shared dates before the oldest remaining report keep the lineup untested", async () => {
  const root = await render(<Models models={models} today={today} releases={[stable]} agreement={2}
    initial={{ view: "testing", date: "2026-10-30", board: "j314s" }} />);
  expect(root.textContent).toContain("No matching Omarchy test through 30 Oct 2026");
  expect(root.textContent).not.toContain("linux-b");
  await click(byText(root, "button", /Time Machine/));
  await click(byText(root, "button", "Back to latest"));
  expect(root.textContent).toContain("linux-b");
});

test("extended headings track horizontal scrolling with a single accessible header per matrix", async () => {
  const root = await render(<Models models={models} today={today} releases={[stable]} agreement={2} initial={{ extended: "1" }} />);
  const viewport = root.querySelector<HTMLElement>('[aria-label^="MacBook support"]')!;
  const strip = viewport.previousElementSibling!;
  expect(strip.getAttribute("aria-hidden")).toBe("true");
  expect(strip.textContent).toEqual(viewport.querySelector("thead")!.textContent);
  viewport.scrollLeft = 160;
  await act(async () => { viewport.dispatchEvent(new Event("scroll")); });
  expect(strip.scrollLeft).toBe(160);
  await click(byText(root, "button", "Testing"));
  expect(strip.textContent).toContain("CPU / GPU");
  expect(strip.textContent).toEqual(viewport.querySelector("thead")!.textContent);
  await click(root.querySelector('input[type="checkbox"]'));
  expect(strip.textContent).not.toContain("CPU / GPU");
  expect(strip.textContent).toEqual(viewport.querySelector("thead")!.textContent);
});

test("Kernel shows fallback context and omits startup legend entries when startup rules were not applied", async () => {
  const unaudited: Release = {
    ...stable, Channel: "edge", Aura: "1.0.0b18.r20261203-2", StartupRules: false,
    Trees: [{ Board: "j314s", Model: laptop.Name, SoC: "t6000", GPU: "disabled", Display: "disabled", WiFi: "listed", Sleep: "listed" }],
  };
  const missingAura: Release = { ...unaudited, Channel: "stable", Aura: "", StartupRules: false };
  const root = await render(<Models models={models} today={today} releases={[unaudited, missingAura]} agreement={2} initial={{}} />);
  expect(root.textContent).toContain("Packaged settings only. This kernel and loader combination has no reviewed startup rules.");
  expect(root.textContent).not.toContain("May enable at startup");
  const channel = root.querySelector<HTMLSelectElement>('[aria-label="Kernel channel"]')!;
  await act(async () => { channel.value = "stable"; channel.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(root.textContent).toContain("Packaged settings only. This kernel and loader combination has no reviewed startup rules.");
  expect(root.textContent).not.toContain("May enable at startup");
});

test("Kernel treats missing StartupRules from an older server as unknown, not missing aura", async () => {
  const olderWithMarks = { ...stable, Channel: "edge", Aura: undefined, StartupRules: undefined } as unknown as Release;
  const olderPlain = {
    ...stable, Channel: "stable", Aura: undefined, StartupRules: undefined,
    Trees: [{ Board: "j314s", Model: laptop.Name, SoC: "t6000", GPU: "disabled", Display: "disabled", WiFi: "listed", Sleep: "listed" }],
  } as unknown as Release;
  const root = await render(<Models models={models} today={today} releases={[olderWithMarks, olderPlain]} agreement={2} initial={{}} />);
  expect(root.textContent).toContain("Kernel icons show device tree settings for this channel.");
  expect(root.textContent).not.toContain("no aura package");
  expect(root.textContent).toContain("May enable at startup");
  const channel = root.querySelector<HTMLSelectElement>('[aria-label="Kernel channel"]')!;
  await act(async () => { channel.value = "stable"; channel.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(root.textContent).toContain("Kernel icons show device tree settings for this channel.");
  expect(root.textContent).not.toContain("no aura package");
  expect(root.textContent).not.toContain("May enable at startup");
});

test("conditional handoffs and the sources behind a result stay distinct", async () => {
  const release = { ...stable, UBoot: "12", BootPackage: "3", Trees: [{ ...stable.Trees![0], GPU: "startup-25g83" }] };
  const report = point(first.Day, "a", "works");
  report.Evidence![0].Sources = ["a", "b"];
  const model = { ...laptop, Installer: "edge", Runs: laptop.Runs!.map((r, i) => ({
    ...r, CPUCores: i ? 10 : 8, GPUCores: 14, Aura: i ? stable.Aura : "b20", UBoot: "12", BootPackage: "2",
  })), Packages: [{ Kernel: "linux-a", Version: "a", History: [report] }] };
  const root = await render(<Models models={[model]} today={today} releases={[release]} agreement={2}
    initial={{ channel: "stable", extended: "1", board: "j314s" }} />);
  const title = (state: string) => root.querySelector(`#model-j314s [data-state="${state}"]`)?.getAttribute("aria-label");
  expect(title("startup-25g83")).toContain("25G83) requires experimental opt-in");
  expect(title("startup-25g83")).toContain("U-Boot 12");
  expect(root.querySelector("dl")?.textContent).toContain("25G83) requires experimental opt-in");
  expect(title("works")).toContain("Multiple CPU/GPU pairs");
  expect(title("works")).toContain("Different loader from selected channel");
  expect(title("works")).toContain("Different omarchy-mac-boot package");
  expect(root.querySelector('a[href="/results/reports/a"]')?.textContent).toContain("Aura b20");
  expect(root.textContent).toContain("Installer tier");
});

test("Kernel view shows reviewed known gaps without marking an untested board as tested", async () => {
  const j804: Board = {
    Board: "j804", Bin: "full", Name: "MacBook Pro (14-inch, M6, 2026)", SoC: "t8152",
    ReferenceSince: "", Installer: "edge", Runs: [], History: [], Packages: [],
  };
  const edge: Release = {
    ...stable, Channel: "edge", Version: "7.3.0.aurora24-1", Kernel: "7.3.0-24-1-ARCH",
    Trees: [{
      Board: "j804", Model: "MacBook Pro (14-inch, M6)", SoC: "t8152",
      GPU: "listed", Display: "startup", DisplayEndpoint: "panel", WiFi: "listed", Sleep: "listed",
      KnownGaps: [
        { Area: "Speakers", Detail: "Not supported yet in kernel 24.", Source: "aurora-7.3.0-24 t8152-j804.dts; aurora-silicon/linux#7927" },
        { Area: "Built-in HDMI", Detail: "Built-in HDMI port stays dark on boot and on hotplug (DPTX link fault 22 on hotplug).", Source: "aurora-silicon/linux#8258" },
      ],
    }],
  };
  const root = await render(<Models models={[j804]} today={today} releases={[edge]} agreement={2}
    initial={{ channel: "edge", board: "j804" }} />);
  expect(root.querySelector('#model-j804 [data-state="startup"]')?.textContent).toBe("↗");
  expect(root.querySelector("#model-j804")?.textContent).toContain("No test");
  expect(root.textContent).toContain("No matching Omarchy test");
  expect(root.textContent).toContain("Known gaps in linux-aurora 7.3.0.aurora24-1");
  expect(root.textContent).toContain("Speakers:");
  expect(root.textContent).toContain("aurora-silicon/linux#7927");
  expect(root.textContent).toContain("Built-in HDMI:");
  expect(root.textContent).toContain("aurora-silicon/linux#8258");
  await click(byText(root, "button", "Testing"));
  expect(root.textContent).not.toContain("Known gaps in linux-aurora");
});

const reviewed: Release = {
  ...stable, Channel: "edge", PolicyPackage: "0.2.14-8", PolicySHA256: "policy",
  Trees: [...stable.Trees!, { ...stable.Trees![0], Board: "j614s", SoC: "t6040" }],
  Defaults: {
    Installer: "2.5.0", Image: "reviewed-edge", CatalogSHA256: "digest",
    DeepSleep: {
      j614s: { SoC: "t6040", Firmware: "26.6.2", State: "default", Reason: "Opt-in on 27.2." },
      j314s: { SoC: "t6000", Firmware: "13.5", State: "varies", Reason: "8 cores allow opt-in." },
    },
  },
};
const pro = { ...laptop, Board: "j614s", SoC: "t6040", Name: "MacBook Pro (14-inch, M4 Pro, 2024)",
  Runs: laptop.Runs!.map(r => ({ ...r, StartupFirmware: "27.2" })) };

test("only shipped defaults get a tick, with the same detail on focus and tap", async () => {
  const root = await render(<Models models={[...models, pro]} today={today} releases={[reviewed]} agreement={2} initial={{ desktops: "1" }} />);
  const cell = root.querySelector<HTMLButtonElement>('#model-j614s [data-state="default"]')!;
  expect(cell.textContent).toBe("✓");
  expect(root.querySelector("#model-j314s")?.textContent).toContain("Varies");
  expect(root.querySelector("#model-j274")?.textContent).not.toContain("✓");
  expect(root.querySelectorAll("tr [data-state=default]")).toHaveLength(1);
  await act(async () => { cell.focus(); });
  const tip = () => document.querySelector('[role="tooltip"]')?.textContent;
  expect(tip()).toContain("Shipped startup firmware 26.6.2");
  expect(tip()).toContain("Opt-in on 27.2.");
  expect(tip()).toContain("Sleep controller · On in package");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(tip()).toBeUndefined();
  await click(cell);
  expect(tip()).toBe(cell.getAttribute("aria-label"));
  expect(root.querySelector("tr[data-open=true]")).toBeNull();
  await act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
  expect(tip()).toBeUndefined();
  await click(root.querySelector('input[type="checkbox"]'));
  expect(root.textContent).toContain("Deep sleep log");
  expect(root.textContent).toContain("Lid + wake test");
  expect(root.querySelectorAll("tr [data-state=default]")).toHaveLength(1);
  const pass = root.querySelector('#model-j614s [data-state="works"]');
  expect(pass?.textContent).toBe("Pass");
  expect(pass?.getAttribute("aria-label")).toContain("Reported startup firmware 27.2");
  await click(root.querySelector("#model-j614s th button"));
  expect(root.textContent).toContain("Opt-in on 27.2.");
  await click(byText(root, "button", "Testing"));
  expect(root.textContent).not.toContain("✓");
});

test("a focused mark keeps its detail on pointer exit and follows the scrolling table", async () => {
  const root = await render(<Models models={[pro]} today={today} releases={[reviewed]} agreement={2} initial={{ extended: "1" }} />);
  const cell = root.querySelector<HTMLButtonElement>('#model-j614s [data-state="default"]')!;
  const viewport = root.querySelector<HTMLElement>('[aria-label^="MacBook support"]')!;
  const tip = () => document.querySelector<HTMLElement>('[role="tooltip"]');
  let x = 600;
  vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 500));
  vi.spyOn(cell, "getBoundingClientRect").mockImplementation(() => new DOMRect(x, 150, 80, 32));
  await act(async () => { cell.focus(); });
  await click(cell);
  await act(async () => { cell.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body })); });
  expect(tip()?.textContent).toBe(cell.getAttribute("aria-label"));
  expect(tip()?.style.left).toBe("480px");
  x = 200;
  await act(async () => { viewport.dispatchEvent(new Event("scroll")); });
  expect(tip()?.style.left).toBe("80px");
  expect(document.activeElement).toBe(cell);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  await act(async () => { viewport.dispatchEvent(new Event("scroll")); });
  expect(tip()).toBeNull();
  await click(cell);
  await act(async () => { cell.blur(); });
  expect(tip()).toBeNull();
});

test("hovering another mark switches the detail without stealing keyboard focus", async () => {
  const root = await render(<Models models={[pro]} today={today} releases={[reviewed]} agreement={2} initial={{}} />);
  const tick = root.querySelector<HTMLButtonElement>('#model-j614s [data-state="default"]')!;
  const wifi = root.querySelector<HTMLButtonElement>('#model-j614s [aria-label^="Wi-Fi"]')!;
  const details = () => Array.from(document.querySelectorAll('[role="tooltip"]'), el => el.textContent);
  await click(tick);
  expect(details()).toEqual([tick.getAttribute("aria-label")]);
  await act(async () => { wifi.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
  expect(details()).toEqual([wifi.getAttribute("aria-label")]);
  expect(document.activeElement).toBe(tick);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(details()).toEqual([]);
  await click(tick);
  expect(details()).toEqual([tick.getAttribute("aria-label")]);
  expect(root.querySelector("tr[data-open=true]")).toBeNull();
});

test("incomplete release identity cannot advertise defaults", async () => {
  for (const release of [{ ...reviewed, PolicySHA256: "" }, { ...reviewed, Defaults: { ...reviewed.Defaults!, CatalogSHA256: "" } }]) {
    const root = await render(<Models models={[pro]} today={today} releases={[release]} agreement={2} initial={{}} />);
    expect(root.textContent).not.toContain("✓");
    expect(root.textContent).toContain("Sleep controller");
  }
});

test("stale releases and historical dates cannot inherit stock ticks", async () => {
  for (const stale of [true, false]) {
    const root = await render(<Models models={[pro]} today={today} releases={[{ ...reviewed, Stale: stale }]}
      agreement={2} initial={stale ? {} : { date: first.Day }} />);
    expect(root.textContent).not.toContain("✓");
    expect(root.textContent).toContain("Sleep controller");
    expect(root.textContent).toContain(stale ? "Refresh failed" : "Historical defaults are unknown");
  }
});

test("navigating to /models resets client state when initial search parameters change", async () => {
  const edge = { ...stable, Channel: "edge" };
  function Host() {
    const [initial, setInitial] = useState<Record<string, string>>({ view: "testing", extended: "1" });
    return (
      <>
        <button type="button" onClick={() => {
          window.history.replaceState(null, "", "/models");
          setInitial({});
        }}>Nav Models</button>
        <Models models={models} today={today} releases={[edge]} agreement={2} initial={initial} />
      </>
    );
  }
  window.history.replaceState(null, "", "/models?view=testing&extended=1");
  const root = await render(<Host />);
  const button = (label: string) => byText(root, "button", label);
  const checkbox = () => root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const channel = () => root.querySelector<HTMLSelectElement>('[aria-label="Kernel channel"]')!;

  // Initially Extended Testing.
  expect(button("Testing")?.getAttribute("aria-pressed")).toBe("true");
  expect(checkbox().checked).toBe(true);

  // Navigating to /models resets to Kernel on Edge without stale state.
  await click(button("Nav Models"));
  expect(button("Kernel")?.getAttribute("aria-pressed")).toBe("true");
  expect(channel().value).toBe("edge");
  expect(checkbox().checked).toBe(false);

  // Next control change writes only the new choice, not stale view=testing.
  await click(checkbox());
  expect(location.search).toBe("?extended=1");

  // Switching to Testing via replaceState and clicking top-level Models resets again.
  await click(button("Testing"));
  expect(location.search).toContain("view=testing");
  await click(button("Nav Models"));
  expect(button("Kernel")?.getAttribute("aria-pressed")).toBe("true");
  expect(channel().value).toBe("edge");
  expect(checkbox().checked).toBe(false);
});
