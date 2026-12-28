import { expect, test } from "vitest";
import { cameraAt, positionPin, routeCamera, type Move } from "./motion";

const from = { lon: 170, lat: 30, scale: 1 };
const to = { lon: -170, lat: -10, scale: 1 };
const trip: Move = { from, to, kind: "focus", start: 100, duration: 800 };

test("focus takes the short way across the dateline, easing at both ends", () => {
  expect(cameraAt(trip, 90)).toEqual(from);
  expect(cameraAt(trip, 200).lon).toBeLessThan(172);
  expect(cameraAt(trip, 500)).toMatchObject({ lon: -180, lat: 10 });
  expect(cameraAt(trip, 800).lon).toBeGreaterThan(-172);
  expect(cameraAt(trip, 900)).toEqual(to);
  expect(cameraAt({ ...trip, to: from }, 500)).toEqual(from);
});

test.each(["input", "coast"] as const)("%s decelerates and can be interrupted from the visible camera", (kind) => {
  const move = { ...trip, kind, to: { ...to, scale: 1.25 } };
  const halfway = cameraAt(move, 500);
  expect(halfway.scale).toBeGreaterThan(1.125);
  expect(halfway.scale).toBeLessThan(1.25);
  expect(cameraAt({ ...trip, start: 500, from: halfway }, 500)).toEqual(halfway);
  expect(cameraAt(move, 1000)).toEqual(move.to);
});

const small = { x: 0, y: -51, half: 34 };
const large = { x: 160, y: 160, half: 143 };

test("pin expansion and a quick reversal both start at the current size and offset", () => {
  const initial = positionPin(undefined, small, 0, true);
  const opening = positionPin(initial, large, 10, false);
  expect(opening?.pose).toEqual(initial?.pose);
  const mid = positionPin(opening, large, 190, false);
  expect(mid?.pose.half).toBe(88.5);
  const reverse = positionPin(mid, small, 195, false);
  expect(reverse?.pose).toEqual(mid?.pose);
  const end = positionPin(reverse, small, 650, false);
  expect(end?.pose).toEqual({ ...small, opacity: 1 });
  expect(end?.moving).toBe(false);
});

test("pins fade out at the horizon and recover if they come back into view", () => {
  const initial = positionPin(undefined, small, 0, true);
  const leaving = positionPin(initial, undefined, 10, false);
  const mid = positionPin(leaving, undefined, 55, false);
  expect(mid?.pose.opacity).toBeGreaterThan(0);
  expect(mid?.pose.opacity).toBeLessThan(1);
  expect(positionPin(mid, small, 60, false)?.pose).toEqual(mid?.pose);
  expect(positionPin(mid, undefined, 160, false)).toBeUndefined();
});

test("switching to reduced motion completes a pending layout immediately", () => {
  const opening = positionPin(undefined, large, 0, false);
  const reduced = positionPin(opening, large, 10, true);
  expect(reduced?.pose).toEqual({ ...large, opacity: 1 });
  expect(reduced?.moving).toBe(false);
  expect(positionPin(reduced, undefined, 15, true)).toBeUndefined();
});

test("framing the Gold Coast to Connecticut Lease shows both endpoints in either view", () => {
  const coast = { lat: -28, lon: 153 };
  const connecticut = { lat: 41, lon: -72 };
  const map = routeCamera(coast, connecticut, true, 1040, 730);
  expect(map.lon).toBe(-139.5);
  expect(map.scale * 135).toBeLessThan(360);
  const globe = routeCamera(coast, connecticut, false, 1040, 730);
  const rad = Math.PI / 180;
  for (const city of [coast, connecticut]) {
    const z = Math.cos((city.lon - globe.lon) * rad) * Math.cos(city.lat * rad);
    expect(z * Math.cos(globe.lat * rad) + Math.sin(city.lat * rad) * Math.sin(globe.lat * rad)).toBeGreaterThan(0.025);
  }
});
