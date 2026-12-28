import { clamp, wrap } from "./motion";

// The shader in sphere.ts inverts this projection for each screen pixel.
// Tilt returns to north-up, the horizon opens to ±180°, and each parallel
// straightens. Both endpoints are exact (orthographic and equirectangular).
export const radians = Math.PI / 180;
export function bentPoint(x: number, y: number, z: number, t: number, lat: number) {
  if (t === 0) return [x, y, z];
  const phi = Math.asin(clamp(y, -1, 1));
  const theta = Math.atan2(x, z);
  const curve = Math.max(0.0001, ((1 - t) * Math.PI) / 2);
  const limit = ((1 + t) * Math.PI) / 2;
  const stretch = (n: number) => Math.sin(curve * n) / Math.sin(curve);
  const half = Math.cos(phi) * (1 - t) + t;
  const facing = Math.min(1, (limit - Math.abs(theta)) * (1 + t * 8));
  return [half * stretch(clamp(theta / limit, -1, 1)), (1 - t / 2) * stretch((phi * 2) / Math.PI) - (t * lat) / 180, facing];
}

export function projected(city: { lon: number; lat: number }, lon: number, lat: number, t: number) {
  const delta = wrap(city.lon - lon);
  const a = delta * radians,
    b = city.lat * radians,
    tilt = (1 - t) * lat * radians;
  const x = Math.sin(a) * Math.cos(b),
    y = Math.sin(b),
    z = Math.cos(a) * Math.cos(b);
  const sphere = [x, y * Math.cos(tilt) - z * Math.sin(tilt), z * Math.cos(tilt) + y * Math.sin(tilt)];
  const map = [delta / 180, (city.lat - lat) / 180, 1];
  return { sphere, map, screen: t === 1 ? map : bentPoint(sphere[0], sphere[1], sphere[2], t, lat) };
}
