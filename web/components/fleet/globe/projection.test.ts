import { expect, test } from "vitest";
import { projected } from "./projection";
import { projectFlat } from "./flat";

test("unfolding keeps the pin and the texture on the same parallel", () => {
  for (const city of [
    { lat: 0, lon: 0 },
    { lat: -27, lon: 153 },
    { lat: 41, lon: -72 },
    { lat: 88, lon: 178 },
  ]) {
    const start = projected(city, 165, 18, 0);
    expect(start.screen).toEqual(start.sphere);
    expect(projected(city, 165, 18, 1).screen).toEqual(projectFlat(city, 165, 18));
    for (let step = 1; step < 100; step++) {
      const t = step / 100;
      const {
        screen: [x, y, z],
        sphere,
      } = projected(city, 165, 18, t);
      if (z <= 0) continue;
      const curve = ((1 - t) * Math.PI) / 2;
      const phi = (Math.asin(((y + (t * 18) / 180) / (1 - t / 2)) * Math.sin(curve)) * Math.PI) / 2 / curve;
      const theta = (Math.asin((x / (t + (1 - t) * Math.cos(phi))) * Math.sin(curve)) * (1 + t) * Math.PI) / 2 / curve;
      expect(Math.cos(theta) * Math.cos(phi)).toBeCloseTo(sphere[2], 6);
      expect(Math.sin(theta) * Math.cos(phi)).toBeCloseTo(sphere[0], 6);
      expect(Math.sin(phi)).toBeCloseTo(sphere[1], 6);
    }
  }
});
