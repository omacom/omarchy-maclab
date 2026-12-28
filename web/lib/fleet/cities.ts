import towns from "../../../internal/server/globe-cities.json";
import { fold, type City } from "./globe";

// GeoNames cities15000 and US, reduced to cities, capitals and states. See THIRD_PARTY_NOTICES.md.
const regions = new Intl.DisplayNames(["en"], { type: "region" });
const catalog = towns as unknown as Record<string, [string, string, number, number, string, "state"?]>;

export function cityOf(id: string): City | undefined {
  if (!Object.hasOwn(catalog, id)) return;
  const [city, country, lat, lon, zone, kind] = catalog[id];
  return { id, city, country: regions.of(country) ?? country, lat, lon, zone, state: kind === "state" };
}

let entries: { city: City; words: string }[] | undefined;
export function findCities(query: string) {
  const term = fold(query);
  if (term.length < 2) return [];
  entries ??= Object.keys(catalog).map((id) => {
    const city = cityOf(id)!;
    return { city, words: fold(city.city + " " + city.country + " " + catalog[id][1] + (city.state ? " state" : "")) };
  });
  return entries
    .filter((e) => e.words.includes(term))
    .sort((a, b) => a.words.indexOf(term) - b.words.indexOf(term) || a.words.localeCompare(b.words))
    .slice(0, 12)
    .map((e) => e.city);
}
