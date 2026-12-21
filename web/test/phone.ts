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
    for (const node of document.querySelectorAll<HTMLElement>("main :is(button,summary,input,select,a[href]), header :is(button,a[href])")) {
      if (!node.checkVisibility() || node.closest(".sr-only")) continue;
      const rect = node.getBoundingClientRect();
      const min = node.matches('button,summary,a[href^="/jobs/"]') ? 44 : 24;
      if (Math.round(rect.height) < min || Math.round(rect.width) < min)
        problems.push(`${Math.round(rect.width)}×${Math.round(rect.height)} ` + node.tagName + " " + (node.getAttribute("aria-label") || node.textContent?.trim().slice(0, 32)));
    }
    return problems;
  });
  expect.soft(faults, path).toEqual([]);
}
