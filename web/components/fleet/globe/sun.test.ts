import { expect, test } from "vitest";
import { skyAt, sunAt, sunlight } from "./sun";

test("the midday Sun passes Greenwich at the March equinox and reaches both tropics", () => {
  const equinox = sunAt(Date.UTC(2026, 2, 20, 12));
  expect(Math.abs(equinox.lat)).toBeLessThan(0.2);
  expect(Math.abs(equinox.lon)).toBeLessThan(2);
  expect(sunAt(Date.UTC(2026, 5, 21, 12)).lat).toBeCloseTo(23.44, 1);
  expect(sunAt(Date.UTC(2026, 11, 21, 12)).lat).toBeCloseTo(-23.44, 1);
});

test("local sky labels track the light, including dawn and dusk across the date line", () => {
  const noon = Date.UTC(2026, 2, 20, 12);
  const sky = (lon: number, time = noon) => skyAt({ lat: 0, lon }, time);
  expect(sky(0)).toBe("Daylight");
  expect(sky(-90)).toBe("Sunrise");
  expect(sky(90)).toBe("Sunset");
  expect(sky(180)).toBe("Night");
  const midnight = noon + 12 * 3600000;
  expect(sky(-180, midnight)).toBe("Daylight");
  expect(sky(90, midnight)).toBe("Sunrise");
  expect(sky(-90, midnight)).toBe("Sunset");
  expect(sunlight({ lat: 0, lon: -180 }, sunAt(midnight))).toBeCloseTo(1, 2);
});
