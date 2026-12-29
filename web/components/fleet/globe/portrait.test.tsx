// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { groupFleet, type GlobeMac } from "@/lib/fleet/globe";
import { DetailPortrait, Face, Portrait } from "./portrait";

test("hosts and borrowers with no shared photo get consistent illustrations without a network request", () => {
  const mac: GlobeMac = { name: "air", host: "sam", borrower: "kai", lab: false, chip: "M3", picture: "air-13", state: "Leased", stateClass: "ready" };
  const { list } = groupFleet([mac]);
  const pictures = list.map((host) => renderToStaticMarkup(<Portrait host={host} />));
  expect(pictures).toHaveLength(2);
  expect(new Set(pictures).size).toBe(2);
  for (const p of pictures) {
    expect(p).toContain("fleet-pilot");
    expect(p).not.toMatch(/https?:|<img/);
  }
  expect(renderToStaticMarkup(<Face name="SAM" />)).toEqual(renderToStaticMarkup(<Face name="sam" />));
});

test("the account's shared thumbnail takes precedence", () => {
  const face = renderToStaticMarkup(<Face name="sam" avatar="data:image/jpeg;base64,AQI=" />);
  expect(face).toContain("<img");
  expect(face).not.toContain("fleet-pilot");
});

test("a Mac detail cannot borrow a sibling enrollment's photo", () => {
  const air: GlobeMac = { name: "air", host: "sam", lab: false, chip: "M3", picture: "air-13", state: "Leased", stateClass: "ready" };
  const { list: [host] } = groupFleet([air, { ...air, name: "pro", avatar: "data:image/png;base64,AQI=" }]);
  expect(host.avatar).toBeDefined();
  expect(renderToStaticMarkup(<DetailPortrait host={host} photo={air.avatar} />)).toContain("fleet-pilot");
  expect(renderToStaticMarkup(<DetailPortrait host={host} photo={host.personalAvatar} />)).not.toContain("<img");
});
