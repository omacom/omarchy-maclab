import type { Locator, Page } from "playwright-core";
import { expect } from "vitest";

// A streamed element can be visible before React attaches its handlers.
export async function hydrated(target: Locator) {
  await expect.poll(() => target.evaluateAll(async elements => {
    const [el] = elements;
    if (elements.length !== 1 || !Object.getOwnPropertyNames(el).some(key => key.startsWith("__reactProps$"))) return false;
    await new Promise(requestAnimationFrame);
    return el.isConnected;
  }), { timeout: 5000 }).toBe(true);
}

// Window listeners mount in an effect. Retry only the search shortcuts,
// never a key that moves focus through a table or confirms a write.
export async function searchShortcut(page: Page, key: "Meta+k" | "/", answer: Locator) {
  await expect.poll(async () => {
    if (!await answer.isVisible()) await page.keyboard.press(key);
    return answer.isVisible();
  }, { timeout: 5000 }).toBe(true);
}
