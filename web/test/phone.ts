import type { Page } from "playwright-core";
import { expect } from "vitest";

export const phone = { width: 390, height: 844 };

export async function fits(page: Page, path: string) {
  const faults = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth) {
      problems.push(`page wider than viewport: ${document.documentElement.scrollWidth} > ${innerWidth}`);
      const outside = Array.from(document.body.querySelectorAll("*")).flatMap(node => {
        const { right, width } = node.getBoundingClientRect();
        if (right <= innerWidth) return [];
        for (let box = node.parentElement; box && box !== document.body; box = box.parentElement)
          if (getComputedStyle(box).overflowX !== "visible") return [];
        return [{ width, right, name: node.localName + (node.id ? "#" + node.id : "") + "." + [...node.classList].join(".") }];
      });
      for (const el of outside.sort((a, b) => b.width - a.width).slice(0, 5))
        problems.push(`${el.name} width ${Math.round(el.width)}, right ${Math.round(el.right)}`);
    }
    for (const table of document.querySelectorAll("main table")) {
      let box = table.parentElement;
      while (box && box !== document.body && !["auto", "scroll"].includes(getComputedStyle(box).overflowX))
        box = box.parentElement;
      if (box && box.scrollWidth > box.clientWidth && box.tabIndex < 0) problems.push("table outside tab order");
    }
    const targets: { name: string; rect: DOMRect }[] = [];
    for (const node of document.querySelectorAll<HTMLElement>("button,summary,input,select,textarea,a[href]")) {
      if (node.matches("p:not(.flex, .grid) a, article li a, article blockquote a, #terms-changed a, [inert] *")) continue;
      if (!node.checkVisibility() || node.closest(".sr-only")) continue;
      const rect = node.getBoundingClientRect();
      const name = node.tagName + " " + (node.getAttribute("aria-label") || node.textContent?.trim().slice(0, 32));
      for (const other of targets) {
        const width = Math.min(rect.right, other.rect.right) - Math.max(rect.left, other.rect.left);
        const height = Math.min(rect.bottom, other.rect.bottom) - Math.max(rect.top, other.rect.top);
        if (width > 0 && height > 0) problems.push(name + " overlaps " + other.name);
      }
      targets.push({ name, rect });
      const min = node.matches('button,summary,a[href^="/jobs/"],a[href^="/fleet?"]') ? 44 : 24;
      if (Math.round(rect.height) < min || Math.round(rect.width) < min)
        problems.push(`${Math.round(rect.width)}×${Math.round(rect.height)} ` + name);
    }
    return problems;
  });
  expect.soft(faults, path).toEqual([]);
}
