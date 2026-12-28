export const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
export const wrap = (n: number) => n - 360 * Math.floor((n + 180) / 360);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);

type Camera = { lon: number; lat: number; scale: number };
export type Move = { from: Camera; to: Camera; start: number; duration: number; kind: "focus" | "pan" | "input" | "coast" };

export function cameraAt(move: Move, now: number) {
  const { from, to, start, duration, kind } = move;
  const t = clamp((now - start) / duration, 0, 1);
  if (t === 1) return to;
  const p = kind === "focus" || kind === "pan" ? ease(t) : 1 - (1 - t) ** 3;
  const delta = wrap(to.lon - from.lon);
  // Pull back slightly on long trips only. Re-selecting a nearby pin should
  // never make the Earth bounce away from the viewer.
  const lift = kind === "focus" ? Math.min(0.1, Math.hypot(delta, to.lat - from.lat) / 1200) : 0;
  return {
    lon: wrap(from.lon + delta * p),
    lat: mix(from.lat, to.lat, p),
    scale: Math.max(0.66, mix(from.scale, to.scale, p) - Math.sin(p * Math.PI) * lift),
  };
}

// Look half way along the shorter route. The flat map wraps in longitude,
// while the globe needs a great-circle midpoint so neither end is behind it.
export function routeCamera(a: Pick<Camera, "lon" | "lat">, b: typeof a, flat: boolean, width: number, height: number) {
  const delta = wrap(b.lon - a.lon);
  if (flat) {
    const span = Math.max(Math.abs(delta), Math.abs(b.lat - a.lat) * width / Math.max(1, height));
    return { lon: wrap(a.lon + delta / 2), lat: (a.lat + b.lat) / 2, scale: clamp(202 / span, 1, 2.6) };
  }
  const rad = Math.PI / 180;
  const x = Math.cos(a.lat * rad) + Math.cos(b.lat * rad) * Math.cos(delta * rad);
  const y = Math.cos(b.lat * rad) * Math.sin(delta * rad);
  const z = Math.sin(a.lat * rad) + Math.sin(b.lat * rad);
  const mid = Math.atan2(z, Math.hypot(x, y)) / rad;
  // A little obliquity shows the flight rising above Earth. Limit it to
  // less than the angular clearance between the endpoints and the limb.
  const clearance = Math.asin(clamp(Math.hypot(x, y, z) / 2, 0, 1)) / rad;
  const tilt = Math.min(18, clearance * 0.6);
  return { lon: wrap(a.lon + Math.atan2(y, x) / rad), lat: mid + (mid > 0 ? -tilt : tilt), scale: 1 };
}

type Offset = { x: number; y: number; half: number };
type Pose = Offset & { opacity: number };
export type Layout = { from: Pose; to: Pose; start: number; pose: Pose; moving: boolean };

// Animate only the offset from the projected city. The actual anchor follows
// the globe exactly, even on a fast drag or a mid-transition direction change.
export function positionPin(last: Layout | undefined, target: Offset | undefined, now: number, instant: boolean): Layout | undefined {
  if (!target && (!last || instant)) return;
  const to = target ? { ...target, opacity: 1 } : { ...last!.to, opacity: 0 };
  if (instant) return { from: to, to, start: now, pose: to, moving: false };
  const previous = last?.to;
  const changed = !previous || previous.x !== to.x || previous.y !== to.y || previous.half !== to.half || previous.opacity !== to.opacity;
  if (!changed && !last.moving) return last;
  const from = changed ? last?.pose ?? { ...to, half: Math.min(to.half, 36), opacity: 0 } : last.from;
  const start = changed ? now : last.start;
  const duration = !target ? 135 : Math.abs(to.half - from.half) > 20 ? 360 : 210;
  const t = clamp((now - start) / duration, 0, 1);
  if (t === 1) return target ? { from, to, start, pose: to, moving: false } : undefined;
  const p = ease(t);
  const pose = {
    x: mix(from.x, to.x, p),
    y: mix(from.y, to.y, p),
    half: mix(from.half, to.half, p),
    opacity: mix(from.opacity, to.opacity, ease(Math.min(1, t * 1.6))),
  };
  return { from, to, start, pose, moving: true };
}
