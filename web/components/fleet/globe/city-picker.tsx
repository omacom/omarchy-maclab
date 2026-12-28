import { useState } from "react";
import { shareMyPin, shareOnGlobe } from "@/app/(lab)/fleet/place";
import { Act } from "@/components/act";
import { cityOf, findCities } from "@/lib/fleet/cities";
import { useRefresh } from "@/lib/live";
import type { Setting } from "./setting";

export default function CityPicker({ name, lab, edit, personal, locations, close }: Setting & { close: () => void }) {
  const refresh = useRefresh();
  const [term, setTerm] = useState("");
  const [city, setCity] = useState(cityOf(edit.city));
  const [avatar, setAvatar] = useState(edit.avatar);
  const results = findCities(term);
  return (
    <div className="grid gap-4">
      <p className="text-ink-secondary">
        The M team will see this location beside{" "}
        {personal ? "your handle, even if you host no Macs" : lab ? "this Mac" : "your GitHub handle and this Mac"}. Choose a nearby
        city or a US state. You can remove it at any time.
      </p>
      {city ? (
        <div className="flex justify-between gap-3 rounded border border-input p-3">
          <strong>
            {city.city}, {city.country}
            {city.state && " (state)"}
          </strong>
          <button className="cursor-pointer text-link" onClick={() => setCity(undefined)}>
            Remove location
          </button>
        </div>
      ) : (
        <div className="grid gap-1">
          <label className="grid gap-2">
            City or US state
            <input
              type="search"
              autoComplete="off"
              placeholder="Find a city or US state"
              value={term}
              className="rounded-md border border-input bg-background px-3 py-2"
              onChange={(e) => setTerm(e.target.value)}
            />
          </label>
          {!term.trim() && !!locations?.length && (
            <fieldset className="mt-2">
              <legend className="mb-2 text-caption text-ink-secondary">Already on this map</legend>
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {locations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="cursor-pointer rounded-md border border-input px-2 py-1 text-caption hover:bg-muted hover:text-link"
                    onClick={() => setCity(c)}
                  >
                    {c.city}, {c.country}{c.state && " (state)"}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {term.trim().length >= 2 && (
            <div className="grid max-h-44 overflow-y-auto rounded-md border border-input">
              {results.length ? (
                results.map((c) => (
                  <button
                    className="cursor-pointer px-3 py-2 text-left hover:bg-muted hover:text-link"
                    key={c.id}
                    onClick={() => {
                      setCity(c);
                      setTerm("");
                    }}
                  >
                    {c.city}, {c.country}
                    {c.state && " (state)"}
                  </button>
                ))
              ) : (
                <p className="p-3 text-ink-secondary">Try a nearby city or US state.</p>
              )}
            </div>
          )}
        </div>
      )}
      {edit.otherHost && <p className="text-ink-secondary">Saving replaces the current host on this Lab-owned Mac.</p>}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={avatar} onChange={(e) => setAvatar(e.target.checked)} />
        {lab ? "I host this Mac. Show my GitHub handle and avatar." : "Show my GitHub avatar on Fleet"}
      </label>
      <Act
        label={city || avatar ? "Save sharing" : "Remove from globe"}
        variant="default"
        disabled={(city?.id ?? "") === edit.city && avatar === edit.avatar}
        run={() =>
          personal
            ? shareMyPin({ city: city?.id ?? "", avatar })
            : shareOnGlobe(name, { device_id: edit.device_id, city: city?.id ?? "", avatar })
        }
        onDone={() => {
          close();
          refresh();
        }}
      />
      <small className="text-muted-foreground">
        Location data from{" "}
        <a className="underline" href="https://www.geonames.org/">
          GeoNames
        </a>
      </small>
    </div>
  );
}
