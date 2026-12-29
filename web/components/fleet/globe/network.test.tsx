// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { groupFleet, type GlobeMac } from "@/lib/fleet/globe";
import { Network } from "./network";
import startup from "./omarchy-startup.svg";

test.each([false, true])("both rings use the Omarchy startup icon for MacBooks (compact %s)", (compact) => {
  const air: GlobeMac = { name: "air", host: "sam", lab: true, chip: "M3", picture: "air-13", state: "Ready", stateClass: "ready" };
  const { list } = groupFleet([
    air,
    { ...air, name: "mini", picture: "mini-flat" },
    { ...air, name: "pro", picture: "pro-14", chip: "M4", borrower: "sam" },
    { ...air, name: "neo", picture: "neo", chip: "A18 Pro", borrower: "sam" },
  ]);
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <Network host={list[0]} compact={compact} inspect={() => {}}>
      Sam
    </Network>,
  );
  const targets = root.querySelectorAll('[role="button"][aria-haspopup="dialog"][tabindex="0"]');
  expect(targets).toHaveLength(4);
  expect(targets[2].getAttribute("aria-label")).toBe("Inspect pro, MacBook Pro 14″ · M4");
  const icons = (ring: string) => Array.from(root.querySelectorAll(ring + " image"), (node) => node.getAttribute("href"));
  expect(icons(".home-node")).toEqual([startup]);
  expect(icons(".loan-node")).toEqual([startup, startup]);
  expect(root.querySelectorAll(".model-label")).toHaveLength(compact ? 0 : 4);
  if (!compact) expect(root.querySelector(".loan-node .model-label")?.textContent).toBe("MacBook Pro 14″ · M4");
});

test.each([true, false])("marks macOS on both rings (compact %s)", (compact) => {
  const air: GlobeMac = { name: "air", host: "sam", lab: true, chip: "M3", picture: "air-13", state: "macOS", stateClass: "macos", macosSeen: 123 };
  const { list } = groupFleet([air, { ...air, name: "pro", host: "other", borrower: "sam" }]);
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <Network host={list.find((h) => h.leases.length)!} compact={compact} inspect={() => {}}>Sam</Network>,
  );
  expect(root.querySelectorAll('[data-health="macos"] .os-beacon')).toHaveLength(2);
  expect(root.querySelectorAll('[aria-label$=", macOS"]')).toHaveLength(2);
});

test.each(["omarchy", "macos"])("a restart names its target %s and keeps the beacon mounted", (target) => {
  const mac: GlobeMac = { name: "air", host: "sam", lab: true, chip: "M3", picture: "air-13", state: "Free", stateClass: "ready" };
  const root = document.createElement("div");
  function show(update: Partial<GlobeMac>) {
    const { list } = groupFleet([{ ...mac, ...update }]);
    root.innerHTML = renderToStaticMarkup(<Network host={list[0]} inspect={() => {}}>Sam</Network>);
    return root.querySelector(".os-beacon");
  }
  show({ host: "", lab: false });
  expect(root.querySelector(".home-node title")?.textContent).toContain("Volunteer unknown");
  show({ host: "", lab: true });
  expect(root.querySelector(".home-node title")?.textContent).toContain("Lab-owned");
  show({ host: "", macHandle: "kai" });
  expect(root.querySelector(".home-node title")?.textContent).toContain("Mac handle @kai");
  expect(root.querySelector(".home-node title")?.textContent).not.toContain("hosted");
  expect(show({ online: true })?.getAttribute("data-visible")).toBe("false");
  expect(show({ switching: target })?.getAttribute("data-restarting")).toBe("true");
  expect(root.querySelector(".mac-target")?.getAttribute("aria-label")).toContain(
    "Restarting into " + (target === "omarchy" ? "Omarchy" : "macOS"),
  );
  expect(show({ macosSeen: 123 })?.getAttribute("data-restarting")).toBe("false");
});

test.each([false, true])("overflow names each restart destination and shows a beacon (compact %s)", (compact) => {
  const mac: GlobeMac = { name: "air", host: "sam", lab: true, chip: "M3", picture: "air-13", state: "Free", stateClass: "ready" };
  const { list } = groupFleet(Array.from({ length: 10 }, (_, i) => ({
    ...mac, name: "mac-" + i, switching: i === 8 ? "macos" : i === 9 ? "omarchy" : undefined,
  })));
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<Network host={list[0]} compact={compact} inspect={() => {}}>Sam</Network>);
  const overflow = root.querySelector('[aria-label^="Inspect 3 more Macs"]')!;
  for (const label of [overflow.getAttribute("aria-label"), overflow.parentElement?.querySelector("title")?.textContent]) {
    expect(label).toContain("Restarting into macOS");
    expect(label).toContain("Restarting into Omarchy");
  }
  expect(overflow.querySelector('.os-beacon[data-visible="true"][data-restarting="true"]')).not.toBeNull();
});
