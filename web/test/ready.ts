import type { Locator, Page } from "playwright-core";
import { expect, vi } from "vitest";

// A streamed part can briefly share an id with the content it replaces.
export async function oneVisible(locator: Locator, timeout = 30_000) {
  await vi.waitFor(async () => {
    expect(await locator.count()).toBe(1);
    expect(await locator.isVisible()).toBe(true);
  }, { timeout });
  return locator;
}

export function readyMain(page: Page) {
  return oneVisible(page.locator('main:not([aria-busy="true"]):not(:has([aria-busy="true"])):has(h1:visible)'), 5000);
}

export async function detached(locator: Locator) {
  await expect.poll(() => locator.count(), { timeout: 30_000 }).toBe(0);
}

// A streamed element can be visible before React attaches its handlers.
export async function hydrated(target: Locator) {
  await expect.poll(() => target.evaluateAll(async elements => {
    const [el] = elements;
    if (elements.length !== 1 || !Object.getOwnPropertyNames(el).some(key => key.startsWith("__reactProps$"))) return false;
    await new Promise(requestAnimationFrame);
    const rect = el.getBoundingClientRect();
    return el.isConnected && el.checkVisibility({ visibilityProperty: true }) && rect.width > 0 && rect.height > 0;
  }), { timeout: 5000 }).toBe(true);
  return target;
}

export async function press(target: Locator) {
  await (await hydrated(target)).press("Enter");
}

export async function click(target: Locator) {
  await (await hydrated(target)).click();
}

export async function fill(target: Locator, text: string) {
  await (await hydrated(target)).fill(text);
}

// Window listeners mount in an effect. Retry only the search shortcuts,
// never a key that moves focus through a table or confirms a write.
export async function searchShortcut(page: Page, key: "Meta+k" | "/", answer: Locator) {
  await expect.poll(async () => {
    if (!await answer.isVisible()) await page.keyboard.press(key);
    return answer.isVisible();
  }, { timeout: 5000 }).toBe(true);
}
