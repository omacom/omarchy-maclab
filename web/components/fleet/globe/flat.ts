import { clamp, wrap } from "./motion";

// The NASA texture is equirectangular. Map coordinates are in units of
// half the world's width, with north up and the camera at (0, 0).
export function projectFlat(city: { lon: number; lat: number }, lon: number, lat: number) {
  return [wrap(city.lon - lon) / 180, (city.lat - lat) / 180, 1];
}

export function flatRoute(a: number[], b: number[], t: number): [number, number] {
  // A route across the Pacific exits one edge and re-enters at the other.
  const dx = wrap((b[0] - a[0]) * 180) / 180;
  const lift = Math.min(0.14, Math.hypot(dx, b[1] - a[1]) * 0.24);
  return [wrap((a[0] + dx * t) * 180) / 180, a[1] + (b[1] - a[1]) * t + lift * Math.sin(Math.PI * t)];
}

export function mapRadius(width: number, height: number) {
  return Math.min(width / 2, height * 0.92);
}

export function mapLatitude(lat: number, radius: number, height: number) {
  // Keep the poles within reach, leaving room for the caption and controls.
  const limit = Math.max(0, 90 - (90 * Math.max(0, height - 150)) / radius);
  return clamp(lat, -limit, limit);
}

export function createMap(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) return null;
  const ctx = context;

  // Compose the two photographs in geographic coordinates only when the
  // Sun moves. Dragging and zooming just sample the resulting atlas.
  const atlas = document.createElement("canvas");
  const paint = atlas.getContext("2d")!;
  // Two copies of a day let us slide the light around the date line
  // without rebuilding 259,200 pixels on every frame of playback.
  const mask = document.createElement("canvas");
  const glow = document.createElement("canvas");
  const night = document.createElement("canvas");
  const w = 720, h = 360;
  mask.width = glow.width = 2 * w;
  mask.height = glow.height = h;
  const brush = mask.getContext("2d")!;
  const amber = glow.getContext("2d")!;
  const alpha = brush.createImageData(w, h);
  const dusk = brush.createImageData(w, h);
  const rad = Math.PI / 180;
  const hours = Array.from({ length: w }, (_, x) => Math.cos(((x + 0.5) / 2) * rad));
  let day: HTMLImageElement;
  let previous = Infinity;

  function prepare(dark: HTMLImageElement, bright: HTMLImageElement) {
    day = bright;
    atlas.width = night.width = dark.naturalWidth;
    atlas.height = night.height = dark.naturalHeight;
    const lights = night.getContext("2d")!;
    lights.filter = "brightness(1.68) saturate(1.65) hue-rotate(-25deg)";
    lights.drawImage(dark, 0, 0);
  }

  function paintMask(latitude: number) {
    if (Math.abs(latitude - previous) < 0.05) return;
    previous = latitude;
    const declination = latitude * rad;
    for (let y = 0; y < h; y++) {
      const lat = (90 - (y + 0.5) / 2) * rad;
      const base = Math.sin(lat) * Math.sin(declination);
      const amplitude = Math.cos(lat) * Math.cos(declination);
      for (let x = 0; x < w; x++) {
        const light = base + amplitude * hours[x];
        const i = (y * w + x) * 4;
        const p = clamp((light + 0.11) / 0.23, 0, 1);
        alpha.data[i + 3] = 255 * p * p * (3 - 2 * p);
        dusk.data[i] = 255;
        dusk.data[i + 1] = 119;
        dusk.data[i + 2] = 38;
        dusk.data[i + 3] = 132 * Math.exp(-Math.abs(light) * 17);
      }
    }
    for (const x of [0, w]) {
      brush.putImageData(alpha, x, 0);
      amber.putImageData(dusk, x, 0);
    }
  }

  function illuminate(sun: { lat: number; lon: number }) {
    paintMask(sun.lat);
    const offset = (180 - sun.lon) * 2;
    const { width, height } = atlas;
    paint.save();
    paint.drawImage(day, 0, 0, width, height);
    paint.fillStyle = "#04609f4a";
    paint.fillRect(0, 0, width, height);
    paint.globalCompositeOperation = "destination-in";
    paint.drawImage(mask, offset, 0, w, h, 0, 0, width, height);
    paint.globalCompositeOperation = "destination-over";
    paint.drawImage(night, 0, 0, width, height);
    paint.restore();
    paint.drawImage(glow, offset, 0, w, h, 0, 0, width, height);
  }

  function draw(lon: number, lat: number, radius: number) {
    const { width, height } = canvas;
    const left = width / 2 - radius;
    const top = height / 2 - radius / 2 + (lat / 180) * radius;
    const start = left - (lon / 180) * radius;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, radius * 2, radius);
    ctx.clip();
    ctx.drawImage(atlas, start, top, radius * 2, radius);
    if (lon) ctx.drawImage(atlas, start + Math.sign(lon) * radius * 2, top, radius * 2, radius);

    // Keep the coordinate grid aligned with the texture at every zoom.
    const step = radius / 12;
    ctx.beginPath();
    for (let x = start - 12 * step; x <= width; x += step) {
      ctx.moveTo(x, top);
      ctx.lineTo(x, top + radius);
    }
    for (let i = 0; i <= 12; i++) {
      ctx.moveTo(0, top + step * i);
      ctx.lineTo(width, top + step * i);
    }
    ctx.strokeStyle = "#759acc16";
    ctx.stroke();
    const fade = ctx.createLinearGradient(0, top, 0, top + radius);
    fade.addColorStop(0, "#0000");
    fade.addColorStop(0.09, "#000");
    fade.addColorStop(0.79, "#000");
    fade.addColorStop(1, "#0000");
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = fade;
    ctx.fillRect(left, top, radius * 2, radius);
    ctx.restore();
  }
  function dispose() {
    atlas.width = mask.width = glow.width = night.width = 0;
  }
  return { prepare, illuminate, draw, dispose };
}
