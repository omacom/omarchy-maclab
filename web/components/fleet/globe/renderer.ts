import type { Stop, leaseRoutes } from "@/lib/fleet/globe";
import { cameraAt, clamp, type Layout, type Move, positionPin, routeCamera, wrap } from "./motion";
import { projected, bentPoint } from "./projection";
import { createMap, flatRoute, mapLatitude, mapRadius } from "./flat";
import { createSphere } from "./sphere";
import night from "./earth.jpg";
import day from "./day.jpg";
import { sunAt } from "./sun";

type Marker = Stop & { labelWidth: number; edge: number; ring: number };

// The two projections share the camera controls, host layouts and route styles.
// The flat map uses a regular canvas, even on devices without WebGL.
export function createGlobe(root: HTMLElement, flat: boolean, onManual: () => void, onFailure: () => void) {
  const globeCanvas = root.querySelector<HTMLCanvasElement>("[data-earth]")!;
  const mapCanvas = root.querySelector<HTMLCanvasElement>("[data-map]")!;
  let earth = flat ? mapCanvas : globeCanvas;
  let sphere: ReturnType<typeof createSphere> = null;
  let map: ReturnType<typeof createMap> = null;
  let blend = flat ? 1 : 0;
  let unfolding: { from: number; to: number; start: number; duration: number } | undefined;
  let drifting = false,
    resumeAt = 0,
    lastFrame = 0;
  function prepare(flatView: boolean) {
    if (flatView && !map) {
      map = createMap(mapCanvas);
      map?.prepare(dark, bright);
      map?.illuminate(light);
    }
    if (!flatView && !sphere) {
      sphere = createSphere(globeCanvas);
      sphere?.prepare(dark, bright);
      sphere?.illuminate(light);
    }
    return flatView ? !!map : !!sphere;
  }
  function shade() {
    if (blend < 1) sphere?.illuminate(light);
    if (blend > 0.8) map?.illuminate(light);
  }
  const events = new AbortController();
  let touring = false,
    tourStart = 0;
  const dark = new Image();
  const bright = new Image();
  let ready = false;
  let playback: number | undefined;
  let light = sunAt(Date.now());
  let twilight: { start: number; duration: number; from: typeof light; to: typeof light } | undefined;
  function illuminate() {
    twilight = undefined;
    light = sunAt(playback ?? Date.now());
    shade();
    draw();
  }
  let loaded = 0;
  dark.onload = bright.onload = () => {
    if (++loaded !== 2) return;
    try {
      if (!prepare(flat)) return onFailure();
      ready = true;
      illuminate();
    } catch {
      onFailure();
    }
  };
  dark.onerror = bright.onerror = onFailure;
  dark.src = night.src;
  bright.src = day.src;
  const clock = setInterval(() => {
    if (ready && !document.hidden && playback === undefined) illuminate();
  }, 30000);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden && ready) {
        illuminate();
        schedule();
      }
    },
    { signal: events.signal },
  );
  globeCanvas.addEventListener(
    "webglcontextlost",
    () => {
      if (!flat) onFailure();
      else {
        sphere = null;
        unfolding = undefined;
        blend = 1;
        draw();
      }
    },
    { signal: events.signal },
  );

  const sky = root.querySelector<HTMLCanvasElement>("[data-stars]")!.getContext("2d")!;
  const pen = root.querySelector<HTMLCanvasElement>("[data-paths]")!.getContext("2d")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  let width = 0,
    height = 0,
    dpr = 1,
    radius = 1;
  let lon = flat ? 10 : 116,
    lat = flat ? 0 : 5,
    scale = 1,
    frame = 0;
  let move: Move | undefined;
  let repaint = false;
  let rearrange = false;
  const layouts = new WeakMap<HTMLElement, Layout>();
  const fadingTags = new WeakMap<HTMLElement, number>();
  let leaseLinks: { from: number; to: number; group: SVGGElement }[] = [];
  let places: Marker[] = [],
    current: Marker | undefined,
    pins: HTMLElement[] = [];

  function resize() {
    width = earth.clientWidth;
    height = earth.clientHeight;
    if (!width || !height) return;
    dpr = Math.min(devicePixelRatio, 2);
    for (const c of [globeCanvas, mapCanvas, pen.canvas]) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    }
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (sky) stars(sky);
    rearrange = flat;
    draw();
  }
  function stars(sky: CanvasRenderingContext2D) {
    sky.canvas.width = earth.width;
    sky.canvas.height = earth.height;
    sky.setTransform(dpr, 0, 0, dpr, 0, 0);
    let seed = 84;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < (width * height) / 410; i++) {
      const x = random() * width,
        y = random() * height,
        k = random() ** 5;
      sky.fillStyle = "rgba(194,219,255," + (0.14 + 0.6 * k) + ")";
      sky.beginPath();
      sky.arc(x, y, 0.3 + 0.64 * k, 0, 2 * Math.PI);
      sky.fill();
      if (k > 0.97) {
        const shine = sky.createRadialGradient(x, y, 0, x, y, 4);
        shine.addColorStop(0, "#88bbff50");
        shine.addColorStop(1, "#5599ff00");
        sky.fillStyle = shine;
        sky.fillRect(x - 4, y - 4, 8, 8);
      }
    }
  }

  // A cyan arc links a borrower to a host. During a tour, show only the itinerary.
  function arc(
    first: ReturnType<typeof projected>,
    second: ReturnType<typeof projected>,
    kind: "lease" | "current" | "itinerary",
    group?: SVGGElement,
  ) {
    const a = first.sphere,
      b = second.sphere;
    const active = kind !== "itinerary";
    const lease = kind === "lease";
    const angle = Math.acos(
      clamp(
        a.reduce((s, f, i) => s + f * b[i], 0),
        -1,
        1,
      ),
    );
    if (blend === 0 && (angle < 0.001 || Math.PI - angle < 0.001)) {
      if (group) group.style.display = "none";
      return;
    }
    // Follow both pins while the Earth unfolds. Keep the atlas route's
    // choice of which way to cross the date line for the whole transition.
    const start = first.screen.map((n, i) => n - first.map[i]);
    const end = second.screen.map((n, i) => n - second.map[i]);
    const point = (t: number): [number, number] | null => {
      const [mx, my] = flatRoute(first.map, second.map, t);
      const fx = mx + start[0] * (1 - t) + end[0] * t;
      const fy = my + start[1] * (1 - t) + end[1] * t;
      let px = fx,
        py = fy;
      if (blend < 1 && angle > 0.001 && Math.PI - angle > 0.001) {
        const u = Math.sin((1 - t) * angle) / Math.sin(angle);
        const v = Math.sin(t * angle) / Math.sin(angle);
        const [x, y, z] = a.map((n, i) => n * u + b[i] * v);
        const lift = 1 + Math.sin(Math.PI * t) * angle * (lease ? 0.25 : 0.108) * (1 - blend);
        const [bx, by, facing] = bentPoint(x, y, z, blend, lat);
        if (facing < 0 && (blend > 0.15 || (x * x + y * y) * lift * lift < 1)) return null;
        // Approach the wrapped atlas arc without sweeping a line across
        // the screen when a route crosses the date line.
        const k = blend * blend;
        px = bx * lift + (wrap((fx - bx * lift) * 180) / 180) * k;
        if (blend > 0.6) px = wrap(px * 180) / 180;
        py = by * lift * (1 - k) + fy * k;
      }
      return [width / 2 + px * radius, height / 2 - py * radius];
    };
    pen.beginPath();
    let path = "";
    let previous: [number, number] | null = null;
    for (let i = 0; i <= 120; i++) {
      const p = point(i / 120);
      const join = previous && p && Math.abs(p[0] - previous[0]) < radius;
      if (p && group) path += (join ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1);
      else if (p && join) pen.lineTo(...p);
      else if (p) pen.moveTo(...p);
      previous = p;
    }
    if (group) {
      group.style.display = path.includes("L") ? "" : "none";
      const line = group.querySelector("path")!;
      if (line.getAttribute("d") !== path) line.setAttribute("d", path);
      return;
    }
    pen.save();
    pen.strokeStyle = active ? "#caff04" : "#b0dfff9c";
    pen.lineWidth = active ? 1.5 : 1;
    pen.setLineDash(active ? [] : [2.5, 4]);
    pen.stroke();
    pen.restore();
    if (active) {
      const t = touring && !reduced.matches ? clamp((performance.now() - tourStart - 1000) / 4150, 0, 1) : 0.5;
      const mid = point(t);
      if (!mid) return;
      pen.save();
      if (touring && !reduced.matches) {
        pen.lineWidth = 2.5;
        for (let i = 0; i < 15; i++) {
          const p = point(Math.max(0, t - i * 0.005));
          if (!p) break;
          pen.fillStyle = "rgba(255,255,200," + (1 - i / 15) + ")";
          pen.beginPath();
          pen.arc(...p, 2 - i * 0.1, 0, Math.PI * 2);
          pen.fill();
        }
      }
      pen.shadowBlur = 9;
      pen.shadowColor = "#caff04";
      pen.fillStyle = "#f5ffcd";
      pen.beginPath();
      pen.arc(...mid, 2.6, 0, Math.PI * 2);
      pen.fill();
      pen.restore();
    }
  }

  // A single clock for the camera, pin layout and tour. Don't redraw the
  // WebGL surface while only overlays are animating, or spin when idle.
  function schedule() {
    if (!frame) frame = requestAnimationFrame(animate);
  }
  function animate(now: number) {
    frame = 0;
    if (unfolding) {
      const { from, to, start, duration } = unfolding;
      const t = reduced.matches ? 1 : clamp((now - start) / duration, 0, 1);
      blend = from + (to - from) * t * t * (3 - 2 * t);
      if (t === 1) {
        blend = to;
        unfolding = undefined;
        rearrange = flat;
      } else schedule();
      repaint = true;
    }
    if (drifting && !reduced.matches && !document.hidden) {
      if (!move && !drag && !unfolding && now >= resumeAt) {
        lon = wrap(lon + Math.min(50, now - lastFrame) * (flat ? 0.0016 : 0.0028));
        repaint = true;
      }
      lastFrame = now;
      schedule();
    }
    if (twilight) {
      const { start, duration, from, to } = twilight;
      const t = reduced.matches ? 1 : clamp((now - start) / duration, 0, 1);
      const p = duration > 100 ? t * t * (3 - 2 * t) : t;
      light = { lat: from.lat + (to.lat - from.lat) * p, lon: wrap(from.lon + wrap(to.lon - from.lon) * p) };
      shade();
      repaint = true;
      if (t < 1) schedule();
      else twilight = undefined;
    }
    if (move) {
      const camera = reduced.matches ? move.to : cameraAt(move, now);
      ({ lon, lat, scale } = camera);
      if (reduced.matches || now >= move.start + move.duration) move = undefined;
      else schedule();
      repaint = true;
    }
    if (repaint) draw();
    else if (ready && width && height) overlays();
  }
  function draw() {
    repaint = false;
    if (!ready || !width || !height) return;
    const sphereSize = Math.max(1, Math.min(width * 0.438, height * 0.426, height / 2 - (width < 760 ? 70 : 54)));
    radius = (sphereSize * (1 - blend) + mapRadius(width, height) * blend) * scale;
    if (blend === 1) lat = mapLatitude(lat, radius, height);
    const alpha = clamp((blend - 0.84) / 0.16, 0, 1);
    globeCanvas.style.opacity = String(1 - alpha * alpha);
    mapCanvas.style.opacity = String(alpha);
    if (sky) sky.canvas.style.opacity = String(1 - blend);
    if (blend < 1) sphere?.draw(lon, lat, radius * dpr, blend);
    if (alpha > 0) map?.draw(lon, lat, radius * dpr);
    overlays();
  }
  function overlays() {
    const now = performance.now();
    if (touring && !reduced.matches) schedule();
    pen.clearRect(0, 0, width, height);
    // While inspecting a flight, reserve the map for its two endpoints.
    // Keep the same pin identities so the rest fade back in on dismissal.
    const flight = touring ? undefined : leaseLinks.find(({ group }) => group.dataset.selected === "true");
    const geometry = places.map((city) => projected(city, lon, lat, blend));
    const points = geometry.map((p) => p.screen);
    if (flight) {
      for (const [i, point] of points.entries()) {
        if (i !== flight.from && i !== flight.to) point[2] = -1;
      }
    }
    if (!touring) {
      for (const link of leaseLinks) {
        const { from, to, group } = link;
        if (flight && link !== flight) group.style.display = "none";
        else arc(geometry[from], geometry[to], "lease", group);
      }
    } else if (places.length > 1) {
      const index = current ? places.indexOf(current) : -1;
      geometry.forEach((point, i) => {
        if (points.length > 2 || i === index) arc(point, geometry[(i + 1) % points.length], i === index ? "current" : "itinerary");
      });
    }

    const cap = root.querySelector<HTMLElement>(".caption")!;
    const controls = (document.fullscreenElement === root ? 225 : 85) + root.querySelector<HTMLElement>(".map-layers")!.offsetWidth;
    const boxes = [{ x: 0, y: 0, w: cap.offsetLeft + cap.offsetWidth + 12, h: cap.offsetTop + cap.offsetHeight + 8 }];
    function fits(x: number, y: number, w: number, h: number) {
      if (x < 6 || x + w > width - 6 || y < 7 || y + h > height - 7) return false;
      if (
        (y < 70 && x + w > width - controls) ||
        y + h > height - 65 ||
        (innerWidth <= 435 && y + h > height - 150 && x + w > width - 56)
      )
        return false;
      return boxes.every((b) => x > b.x + b.w + 3 || x + w + 3 < b.x || y > b.y + b.h + 3 || y + h + 3 < b.y);
    }
    const visible = [];
    const order = places
      .map((_, i) => i)
      .sort((a, b) => Number(places[b] === current) - Number(places[a] === current) || points[b][2] - points[a][2]);
    for (const i of order) {
      const [x, y, z] = points[i],
        pin = pins[i],
        city = places[i];
      const dx = width / 2 + radius * x,
        dy = height / 2 - radius * y;
      // While panning at world scale, let a marker fade before it wraps
      // from one edge of the atlas to the other.
      const edge = blend > 0.7 ? clamp(((1 - Math.abs(x)) * radius) / 32, 0, 1) : 1;
      const facing = edge > 0 && z >= 0.025 && dx >= 0 && dy >= 0 && dx <= width && dy <= height;
      const last = layouts.get(pin);
      if (!facing && !last) continue;
      const active = city === current;
      const color = active ? "#caff04" : "#d4f2ff";
      if (facing) {
        pen.fillStyle = color;
        pen.beginPath();
        pen.arc(dx, dy, active ? 4 : 2.8, 0, Math.PI * 2);
        pen.fill();
        pen.strokeStyle = color + "85";
        pen.beginPath();
        pen.arc(dx, dy, active ? 9 : 6, 0, Math.PI * 2);
        pen.stroke();
      }

      const leased = pin.dataset.leased === "true";
      const mobile = width < 560;
      const small = flat ? (mobile ? 22 : leased ? 38 : 30) : (leased ? 46 : 34) * (mobile ? 0.77 : 1);
      const max = flat ? Math.min(width * 0.17, height * 0.2) : Math.min(width * 0.27, height * 0.22);
      const sizes = active ? [Math.min(city.edge, max), Math.min(max, mobile ? 54 : 80)] : [small];
      // Fan out around the true coordinates. Draw the closest northern
      // neighbour above a southern one, then try the other three sides.
      const above = points.some(([px, py, pz], j) => j !== i && pz > 0.025 && py > y && Math.hypot(px - x, py - y) * radius < 65);
      const findShift = (half: number) => {
        const d = half + (mobile ? 11 : 17);
        const up = above ? d : -d;
        const across = x < 0 ? -d : d;
        const candidates = [
          [0, up],
          [0, -up],
          [across, 0],
          [-across, 0],
          [across, up],
          [-across, up],
          [across, -up],
          [-across, -up],
        ];
        if (flat) {
          // Dense areas can need a wider fan. Try the outside of the group
          // before placing a network over another city's coordinates.
          if (active) {
            for (const extra of [mobile ? 28 : 40, mobile ? 52 : 92]) {
              for (const [a, b] of candidates.slice(0, 8)) {
                candidates.push([a + Math.sign(a) * extra, b + Math.sign(b) * extra]);
              }
            }
          } else {
            for (const n of [2, 3]) {
              for (let k = -n; k <= n; k++) {
                candidates.push([k * d, -n * d], [k * d, n * d], [-n * d, k * d], [n * d, k * d]);
              }
            }
          }
        }
        // Keep a working side as the city crosses the centre of the screen.
        // Only switch when a collision or the viewport edge forces it.
        if (!rearrange && last?.to.half === half) candidates.unshift([last.to.x, last.to.y]);
        // Leave space around nearby cities for their own pins, especially
        // the other endpoint of a Lease.
        let fallback;
        const clearance = half + (flat && active ? 23 : 9);
        for (const pair of candidates) {
          const [a, b] = pair;
          if (!fits(dx + a - half, dy + b - half, half * 2, half * 2)) continue;
          fallback ??= pair;
          if (!active && !flat) return pair;
          if (
            points.every(
              ([px, py, pz], j) =>
                j === i || pz < 0.025 || Math.abs((px - x) * radius - a) > clearance || Math.abs((y - py) * radius - b) > clearance,
            )
          )
            return pair;
        }
        return fallback;
      };
      let half = sizes[0];
      let shift = facing ? findShift(half) : undefined;
      if (facing && !shift && active) {
        half = sizes[1];
        shift = findShift(half);
      }
      // Reserve the destination, not each intermediate frame. Otherwise a
      // pin in flight can keep displacing its neighbours back and forth.
      const target = shift ? { x: shift[0], y: shift[1], half } : undefined;
      const layout = positionPin(last, target, now, reduced.matches);
      if (!layout) {
        layouts.delete(pin);
        fadingTags.delete(pin);
        pin.hidden = true;
        continue;
      }
      layouts.set(pin, layout);
      if (layout.moving) schedule();
      const { x: a, y: b, half: size, opacity } = layout.pose;
      const end = Math.max(0, 1 - (size * city.ring) / (city.edge * Math.hypot(a, b)));
      pen.globalAlpha = opacity;
      pen.strokeStyle = color;
      pen.beginPath();
      pen.moveTo(dx, dy);
      pen.lineTo(dx + a * end, dy + b * end);
      pen.stroke();
      pen.globalAlpha = 1;
      pin.classList.toggle("small-ring", !active || size < city.edge * 0.72);
      pin.hidden = false;
      pin.style.opacity = String(opacity * edge);
      pin.inert = !target;
      pin.style.width = pin.style.height = size * 2 + "px";
      pin.style.transform = `translate3d(${dx + a - size}px,${dy + b - size}px,0)`;
      if (!target) continue;
      const cx = dx + target.x,
        center = dy + target.y;
      boxes.push({ x: cx - half, y: center - half, w: half * 2, h: half * 2 });
      visible.push({ pin, dx: cx, center, x, city, margin: half + 10, active });
    }
    rearrange = false;
    if (flat && innerWidth <= 560) return; // The caption names the selection on a phone.
    for (const { pin, dx, center, x, city, margin, active } of visible) {
      const w = active && !(innerWidth <= 870) ? Math.max(city.labelWidth, 139) : city.labelWidth;
      const h = innerWidth <= 870 ? 22 : active ? 64 : 42;
      const sides = [
        { side: "west", x: dx - margin - w, y: center - h / 2 },
        { side: "east", x: dx + margin, y: center - h / 2 },
      ];
      if (x >= 0) sides.reverse();
      if (active || flat)
        sides.push({ side: "north", x: dx - w / 2, y: center - margin - h }, { side: "south", x: dx - w / 2, y: center + margin });
      // A long city name in a cluster may fit above a portrait when
      // aligned to its left or right edge instead of centred on it.
      if (flat) {
        const half = margin - 10;
        for (const [side, top] of [
          ["north", center - margin - h],
          ["south", center + margin],
        ] as const) {
          sides.push({ side: side + "-start", x: dx - half, y: top }, { side: side + "-end", x: dx + half - w, y: top });
        }
      }
      const options = sides.filter((s) => fits(s.x, s.y, w, h));
      const tag = options.find((s) => s.side === pin.dataset.tag) ?? options[0];
      // Fade out in place before moving a label across its portrait.
      const side = tag?.side;
      if (!reduced.matches && pin.dataset.tag && pin.dataset.tag !== side && !fadingTags.has(pin)) {
        fadingTags.set(pin, now + 100);
      }
      const fading = !reduced.matches && now < (fadingTags.get(pin) ?? 0);
      if (fading) schedule();
      else {
        fadingTags.delete(pin);
        if (side) pin.dataset.tag = side;
        else delete pin.dataset.tag;
      }
      pin.classList.toggle("hide-tag", fading || !side);
      if (tag) boxes.push({ x: tag.x, y: tag.y, w, h });
    }
  }

  function focus(city?: Marker, instant = false) {
    if (flat) {
      // At world scale all locations are already in view. At closer zoom
      // levels, pan to the next host without losing the chosen magnification.
      if (!city) {
        fly({ lon: 10, lat: 0, scale: 1 }, "pan", 470);
      } else if (instant || (scale <= 1 && !drifting)) {
        move = undefined;
        draw();
      } else {
        fly({ lon: city.lon, lat: mapLatitude(city.lat, radius, height), scale }, "pan", 560);
      }
      return;
    }
    // Keep nearby stops in shot, with space for the selected label.
    const nearby = city ? places.filter((p) => Math.abs(wrap(p.lon - city.lon)) < 88 && Math.abs(p.lat - city.lat) < 82) : [];
    const center =
      city && nearby.length > 1
        ? {
            lon: city.lon + clamp(nearby.reduce((n, p) => n + wrap(p.lon - city.lon), 0) / nearby.length, -35, 35),
            lat: city.lat + clamp(nearby.reduce((n, p) => n + p.lat - city.lat, 0) / nearby.length, -30, 30),
          }
        : city;
    const to = { lon: center ? wrap(center.lon - 10) : 116, lat: center ? center.lat * 0.85 : 5, scale: 1 };
    const distance = Math.hypot(wrap(to.lon - lon), to.lat - lat, 45 * (scale - 1));
    fly(to, "focus", instant || distance < 0.01 ? 0 : Math.min(1550, 440 + 7 * distance));
  }

  function fly(to: Move["to"], kind: Move["kind"], duration: number) {
    if (reduced.matches || !duration) {
      move = undefined;
      ({ lon, lat, scale } = to);
      draw();
      return;
    }
    move = { from: { lon, lat, scale }, to, start: performance.now(), duration, kind };
    schedule();
  }
  function manual() {
    move = undefined;
    resumeAt = performance.now() + 12000;
    if (touring || drifting) onManual();
  }
  function nudge(x: number, y: number, factor: number, pointer?: WheelEvent) {
    // Repeated wheel ticks and keystrokes accumulate against the destination.
    // Interrupt a trip or coast at the visible position instead.
    const base = move?.kind === "input" ? move.to : { lon, lat, scale };
    manual();
    if (flat) {
      const next = clamp(base.scale * factor, 1, 6);
      const size = mapRadius(width, height);
      // Wheel zoom stays under the pointer. The +/- controls aim at the
      // selected host when it is visible, otherwise the viewport centre.
      if (size && factor !== 1) {
        let dx = current ? wrap(current.lon - base.lon) : 0;
        let dy = current ? current.lat - base.lat : 0;
        const degrees = 180 / (size * base.scale);
        if (pointer) {
          const rect = earth.getBoundingClientRect();
          dx = (pointer.clientX - rect.left - width / 2) * degrees;
          dy = (height / 2 - pointer.clientY + rect.top) * degrees;
        } else if (Math.abs(dx) > (width / 2) * degrees || Math.abs(dy) > (height / 2) * degrees) {
          dx = dy = 0;
        }
        x += dx * (1 - base.scale / next);
        y += dy * (1 - base.scale / next);
      }
      fly({ lon: wrap(base.lon + x), lat: mapLatitude(base.lat + y, size * next, height), scale: next }, "input", 240);
      return;
    }
    fly({ lon: wrap(base.lon + x), lat: clamp(base.lat + y, -86, 86), scale: clamp(base.scale * factor, 0.66, 2.4) }, "input", 240);
  }
  const zoom = (v: number) => nudge(0, 0, v);
  const space = earth.parentElement!;
  const signal = events.signal;
  let drag: { x: number; y: number; id: number; time: number; vx: number; vy: number } | undefined;
  space.addEventListener(
    "pointerdown",
    (e) => {
      if (drag || !ready || e.button !== 0 || !(e.target instanceof Element)) return;
      if (e.target.closest(".mac-target")) return;
      const source = e.target.closest(".pin-target, [data-earth], [data-map]");
      if (!source) return;
      manual();
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId, time: e.timeStamp, vx: 0, vy: 0 };
      // A press on a pin can still become a click until the pointer moves.
      source.setPointerCapture(e.pointerId);
    },
    { signal },
  );
  space.addEventListener(
    "pointermove",
    (e) => {
      if (drag?.id !== e.pointerId) return;
      const x = e.clientX - drag.x;
      const y = e.clientY - drag.y;
      if (!earth.hasPointerCapture(e.pointerId)) {
        if (Math.hypot(x, y) < 5) return;
        earth.setPointerCapture(e.pointerId);
      }
      const dt = Math.max(4, e.timeStamp - drag.time);
      const factor = (60 + 120 * blend) / radius;
      const amount = 1 - Math.exp(-dt / 32);
      drag.vx += ((-x * factor) / dt - drag.vx) * amount;
      drag.vy += ((y * factor) / dt - drag.vy) * amount;
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.time = e.timeStamp;
      lon = wrap(lon - x * factor);
      lat = flat ? mapLatitude(lat + y * factor, radius, height) : clamp(lat + y * factor, -86, 86);
      repaint = true;
      schedule();
    },
    { signal },
  );
  space.addEventListener(
    "pointerup",
    (e) => {
      if (drag?.id !== e.pointerId) return;
      const { vx, vy, time } = drag;
      drag = undefined;
      const speed = Math.hypot(vx, vy);
      if (reduced.matches || speed < 0.008 || e.timeStamp - time > 70) return;
      // A cubic ease-out travels for one third its duration at launch speed.
      const coast = Math.min(135, 28 / speed) * Math.exp(-(e.timeStamp - time) / 45);
      const endLat = lat + vy * coast;
      fly(
        { lon: wrap(lon + vx * coast), lat: flat ? mapLatitude(endLat, radius, height) : clamp(endLat, -86, 86), scale },
        "coast",
        405,
      );
    },
    { signal },
  );
  space.addEventListener(
    "lostpointercapture",
    (e) => {
      if (drag?.id === e.pointerId && !earth.hasPointerCapture(e.pointerId)) drag = undefined;
    },
    { signal },
  );
  space.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
      nudge(0, 0, Math.exp(-0.0015 * e.deltaY * unit), e);
    },
    { passive: false, signal },
  );
  reduced.addEventListener("change", schedule, { signal });
  const keydown = (e: KeyboardEvent) => {
    const arrows: Record<string, number[]> = { ArrowUp: [0, 12], ArrowDown: [0, -12], ArrowLeft: [-18, 0], ArrowRight: [18, 0] };
    if (Object.hasOwn(arrows, e.key)) {
      const [x, y] = arrows[e.key];
      nudge(x, y, 1);
    } else if (e.key === "Home") {
      manual();
      focus(flat ? undefined : current);
    } else if (["-", "+", "="].includes(e.key)) zoom(e.key === "-" ? 0.8 : 1.25);
    else return;
    e.preventDefault();
  };
  globeCanvas.addEventListener("keydown", keydown, { signal });
  mapCanvas.addEventListener("keydown", keydown, { signal });
  const observer = new ResizeObserver(resize);
  observer.observe(earth);
  return {
    zoom,
    drift(on: boolean) {
      drifting = on;
      lastFrame = performance.now();
      if (on) schedule();
    },
    locate(id: string) {
      const city = places.find((p) => p.id === id);
      if (!city) return;
      resumeAt = performance.now() + 6500;
      fly(
        {
          lon: city.lon,
          lat: flat ? mapLatitude(city.lat, mapRadius(width, height) * 1.38, height) : city.lat,
          scale: flat ? 1.38 : 1.08,
        },
        flat ? "pan" : "focus",
        1150,
      );
    },
    projection(next: boolean) {
      if (flat === next) return;
      flat = next;
      earth = flat ? mapCanvas : globeCanvas;
      if (!ready) {
        blend = Number(flat);
        focus(flat ? undefined : current, true);
        return;
      }
      try {
        if (!prepare(flat)) return onFailure();
      } catch {
        return onFailure();
      }
      map?.illuminate(light);
      sphere?.illuminate(light);
      drag = undefined;
      const to = Number(flat);
      const duration = 1320 * Math.max(0.15, Math.abs(to - blend));
      unfolding = { from: blend, to, start: performance.now(), duration };
      // Keep the chosen longitude inside the map. Return to the pin
      // when rolling the atlas back into a globe.
      let targetLon = lon;
      if (current) {
        const delta = wrap(current.lon - lon);
        targetLon = flat ? wrap(lon + delta - clamp(delta, -105, 105)) : wrap(current.lon - 10);
      }
      const targetLat = flat ? 0 : current ? current.lat * 0.85 : lat;
      const target = { lon: targetLon, lat: targetLat, scale: 1 };
      if (reduced.matches) {
        blend = to;
        unfolding = undefined;
      }
      fly(target, "pan", duration);
      schedule();
    },
    time(at?: number, continuous = false) {
      if (playback === at) return;
      playback = at;
      if (!ready) return;
      if (reduced.matches) return illuminate();
      twilight = { from: light, to: sunAt(at ?? Date.now()), start: performance.now(), duration: continuous ? 80 : 340 };
      schedule();
    },
    connect(from: number, to: number) {
      if (!places[from] || !places[to]) return;
      const goal = routeCamera(places[from], places[to], flat, width, height);
      const distance = Math.hypot(wrap(goal.lon - lon), goal.lat - lat, (scale - goal.scale) * 45);
      fly(goal, flat ? "pan" : "focus", Math.min(1350, 360 + 6 * distance));
    },
    tour(on: boolean) {
      touring = on;
      tourStart = performance.now();
      draw();
    },
    show(list: Stop[], selected: string | undefined, nodes: HTMLElement[], routes: ReturnType<typeof leaseRoutes>) {
      const first = !pins.length;
      const previous = current?.id;
      places = list.map((city, i) => {
        pen.font = (city.id === selected ? "600 16px" : "500 14px") + " sans-serif";
        const name = Math.max(...city.hosts.map((h) => h.name.length));
        const { edge, ring } = nodes[i].querySelector<HTMLElement>(".network")!.dataset;
        return {
          ...city,
          edge: Number(edge),
          ring: Number(ring),
          labelWidth: Math.ceil(Math.max(pen.measureText(city.city).width + (city.id === selected ? 79 : 20), name * 7, 69)) + 10,
        };
      });
      const groups = root.querySelectorAll<SVGGElement>(".lease-route");
      leaseLinks = routes.map(({ from, to }, i) => ({ from, to, group: groups[i] }));
      pins = nodes;
      current = places.find((p) => p.id === selected);
      rearrange = flat && previous !== selected;
      if (!current) move = undefined;
      if (previous === selected || !current) return draw();
      tourStart = performance.now();
      focus(current, first);
    },
    home() {
      manual();
      focus(flat ? undefined : current);
    },
    dispose() {
      observer.disconnect();
      events.abort();
      cancelAnimationFrame(frame);
      for (const canvas of [globeCanvas, mapCanvas, sky?.canvas]) canvas?.style.removeProperty("opacity");
      clearInterval(clock);
      bright.onload = bright.onerror = dark.onload = dark.onerror = null;
      sphere?.dispose();
      map?.dispose();
    },
  };
}
