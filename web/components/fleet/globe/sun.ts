import { wrap } from "./motion";

const rad = Math.PI / 180;
type Coordinates = { lat: number; lon: number };

// Subsolar point, east-positive. US Naval Observatory's approximate solar
// coordinates and equation of time: https://aa.usno.navy.mil/faq/sun_approx
export function sunAt(time: number): Coordinates {
  const days = (time - Date.UTC(2000, 0, 1, 12)) / 86400000;
  const anomaly = (357.529 + 0.98560028 * days) * rad;
  const mean = 280.459 + 0.98564736 * days;
  const longitude = (mean + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * rad;
  const tilt = (23.439 - 0.00000036 * days) * rad;
  const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude)) / rad;
  return {
    lon: wrap(rightAscension - mean - 360 * (days % 1)),
    lat: Math.asin(Math.sin(tilt) * Math.sin(longitude)) / rad,
  };
}

export function sunlight(city: Coordinates, sun: Coordinates) {
  const a = sun.lat * rad;
  const b = city.lat * rad;
  return Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos((city.lon - sun.lon) * rad);
}

export function skyAt(city: Coordinates, time: number) {
  const sun = sunAt(time);
  const light = sunlight(city, sun);
  if (light > 0.075) return "Daylight";
  if (light < -0.1) return "Night";
  return wrap(city.lon - sun.lon) < 0 ? "Sunrise" : "Sunset";
}
