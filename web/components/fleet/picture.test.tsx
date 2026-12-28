// @vitest-environment jsdom
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { MacPicture } from "./picture";

test("Fleet serves each Mac picture locally and falls back to the unknown board", () => {
  const dir = join(import.meta.dirname, "macpics");
  const files = readdirSync(dir).filter(file => file.endsWith(".svg"));
  const picture = (name: string) => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<MacPicture picture={name} />);
    return root.querySelector("img")!.getAttribute("src");
  };
  expect(files).toContain("unknown.svg");
  expect(picture("no-board")).toBe(picture("unknown"));
  for (const file of files) {
    const name = file.slice(0, -4);
    expect(picture(name)).toBe("/components/fleet/macpics/" + file);
    const svg = readFileSync(join(dir, file), "utf8");
    expect(Buffer.byteLength(svg)).toBeLessThanOrEqual(8192);
    expect(svg).toContain('viewBox="0 0 160 110"');
    expect(svg.match(/class="lit"/g)).toHaveLength(1);
    expect(svg).not.toMatch(/style|<script|<image|<foreignObject|href="http|url\(http|<text|filter=|\son[a-z]+=/i);
    for (const [, id] of svg.matchAll(/\bid="([^"]+)"/g)) expect(id.startsWith("three-" + name + "-")).toBe(true);
  }
});
