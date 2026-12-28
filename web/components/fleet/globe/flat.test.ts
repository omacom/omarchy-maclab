import { expect, test } from "vitest";
import { flatRoute, mapLatitude, mapRadius, projectFlat } from "./flat";
import { cameraAt } from "./motion";

test("the overview fits the full map, placing the equator at the centre and north at the top", () => {
  expect(mapRadius(1000, 760)).toBe(500);
  expect(mapRadius(1600, 640)).toBeLessThan(640);
  expect(projectFlat({ lon: 10, lat: 0 }, 10, 0)).toEqual([0, 0, 1]);
  expect(projectFlat({ lon: -80, lat: 45 }, 10, 0)).toEqual([-0.5, 0.25, 1]);
  expect(projectFlat({ lon: -175, lat: -25 }, 175, -25)[0]).toBeCloseTo(10 / 180);
});

test("Pacific routes reach both pins and wrap at the frame edge", () => {
  const a = projectFlat({ lon: 170, lat: 10 }, 0, 0);
  const b = projectFlat({ lon: -160, lat: -20 }, 0, 0);
  expect(flatRoute(a, b, 0)).toEqual(a.slice(0, 2));
  expect(flatRoute(a, b, 0.25)[0]).toBeGreaterThan(0.98);
  expect(flatRoute(a, b, 0.5)[0]).toBeLessThan(-0.95);
  expect(flatRoute(a, b, 1)[0]).toBeCloseTo(b[0]);
  expect(flatRoute(a, b, 1)[1]).toBeCloseTo(b[1]);
});

test("a flat pan stays at the chosen zoom and cannot lose the world beyond a pole", () => {
  const from = { lon: 170, lat: 30, scale: 2 };
  const to = { lon: -170, lat: -10, scale: 2 };
  expect(cameraAt({ from, to, start: 0, duration: 500, kind: "pan" }, 250)).toEqual({ lon: -180, lat: 10, scale: 2 });
  expect(mapLatitude(20, 500, 760)).toBe(0);
  expect(mapLatitude(20, 1000, 760)).toBe(20);
  expect(mapLatitude(-100, 1000, 760)).toBeCloseTo(-35.1);
});
