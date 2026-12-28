"use client";

import {
  Radio,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Hand,
  Laptop,
  Maximize,
  Minimize,
  Minus,
  Moon,
  Pause,
  Play,
  Plus,
  Search,
  Sun,
  Sunrise,
  Sunset,
} from "lucide-react";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import Link from "@/components/link";
import {
  count,
  type City,
  type GlobeMac,
  groupFleet,
  leaseRoutes,
  type Host,
  matches,
  placementNote,
  machinesOf,
  modelOf,
  type PersonPin,
} from "@/lib/fleet/globe";
import type { View } from "@/lib/fleet/list";
import { FleetViews } from "../views";
import { MacPicture } from "../picture";
import { FleetState } from "../state";
import type { createGlobe } from "./renderer";
import { Network, LeaseLight, type Inspect } from "./network";
import { Details, type Inspection } from "./details";
import { fleetAt, healthOf, type Health } from "@/lib/fleet/playback";
import { Mission, useSignals, type Stats } from "./mission";
import { HealthKey, MapLayers, TimeMachine, usePlayback } from "./time-machine";
import { skyAt } from "./sun";
import { GlobeSetting } from "./setting";
import "./globe.css";

function Portrait({ host }: { host: Host }) {
  return (
    <span className="portrait" aria-hidden>
      {host.lab && !host.name.startsWith("@") ? (
        <Laptop size="58%" />
      ) : host.avatar ? (
        // A small inline GitHub thumbnail, already fetched by the web.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={host.avatar} alt="" draggable={false} />
      ) : host.name.startsWith("@") ? (
        host.name.slice(1, 3).toUpperCase()
      ) : (
        "?"
      )}
    </span>
  );
}

function localTime(host: Host, now?: Date) {
  if (!now || !host.city) return "";
  try {
    return now.toLocaleTimeString("en-GB", { timeZone: host.city.zone, hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function Sky({ host, now }: { host: Host; now?: Date }) {
  if (!now || !host.city) return null;
  const sky = skyAt(host.city, now.getTime());
  const Icon = { Daylight: Sun, Night: Moon, Sunrise, Sunset }[sky];
  const time = localTime(host, now);
  const label = sky + " · " + time + (host.city.state ? " approximate local time" : " local time");
  return (
    <span className="host-sky" data-sky={sky} title={label} aria-label={label} role="img">
      <Icon size={14} aria-hidden />
      {host.city.state ? "≈" : ""}
      {time}
    </span>
  );
}

type Props = {
  observed: string;
  stats: Stats;
  view: View;
  macs: GlobeMac[];
  people: PersonPin[];
  myPin?: { city: string; avatar: boolean };
  filtered: boolean;
};

const noHost: Host = { id: "", name: "", lab: false, macs: [], leases: [] };

export function FleetGlobe({ view, macs: live, people, myPin, filtered, observed, stats }: Props) {
  const mode = usePlayback(live, observed, view);
  const { at, isolate } = mode;
  const replay = at !== undefined;
  const scene = useMemo(() => (at === undefined ? live : fleetAt(live, at)), [live, at]);
  const macs = useMemo(() => (isolate ? scene.filter((m) => healthOf(m) === isolate) : scene), [scene, isolate]);
  const flat = view.projection === "map";
  const title = flat ? "Fleet map" : "Fleet globe";
  const { places, list, initial, missing } = useMemo(
    () => groupFleet(macs, people, (filtered && !!macs.length) || !!isolate || replay),
    [macs, people, filtered, isolate, replay],
  );
  const routes = useMemo(() => leaseRoutes(places), [places]);
  const pathID = useId();
  const [inspection, inspect] = useState<Inspection>();
  const inspecting = inspection?.name ?? inspection?.names[0];
  const [chosen, choose] = useState(() => initial?.id ?? "");
  const [outgoing, leave] = useState<string>();
  const [term, search] = useState("");
  const [unplaced, onlyUnplaced] = useState(false);
  const [tour, play] = useState(false);
  const [expanded, expand] = useState(false);
  const [mission, setMission] = useState(false);
  const [target, setTarget] = useState<string>();
  const enteredFull = useRef(false);
  const [failedView, fail] = useState<View["projection"]>();
  const failed = !!failedView && failedView === view.projection;
  const [today, tick] = useState<Date>();
  const now = replay ? new Date(at) : today;
  const root = useRef<HTMLDivElement>(null);
  const globe = useRef<ReturnType<typeof createGlobe>>(null);
  const directory = useRef<HTMLDivElement>(null);
  const selected = list.find((h) => h.id === chosen) ?? list.find((h) => h.macs.some((m) => m.name === chosen)) ?? initial ?? noHost;
  const previous = list.find((h) => h.id === outgoing && h !== selected);
  const visible = list.filter((h) => (!unplaced || !h.city) && matches(h, term));
  const leaseCount = macs.filter((m) => m.borrower).length;
  const canPlace = list.find((h) => h.macs.some((m) => m.edit));
  const index = places.findIndex((p) => p.id === selected.city?.id);
  const touring = tour && index >= 0 && places.length > 1 && !failed;

  const stopTour = () => play(false);
  const signals = useSignals({
    live: replay ? live : macs,
    observed,
    replay,
    mission,
    blocked: !!inspection,
    focus: (e) => {
      const m = macs.find((mac) => mac.name === e.name);
      if (m) visit(m);
    },
  });
  const flash = signals.flash;
  const featured = macs.find((m) => m.name === (flash?.name ?? target));
  function visit(mac: GlobeMac) {
    const host = list.find((h) => h.macs.some((m) => m.name === mac.name));
    if (!host) return;
    setTarget(mac.name);
    changeHost(host);
    if (host.city) globe.current?.locate(host.city.id);
  }
  const resetMission = useEffectEvent(() => {
    signals.stop();
    setMission(false);
    setTarget(undefined);
    enteredFull.current = false;
  });
  function leaveMission() {
    signals.stop();
    setMission(false);
    setTarget(undefined);
    if (enteredFull.current && document.fullscreenElement === root.current) void document.exitFullscreen();
    enteredFull.current = false;
  }
  function enterMission() {
    stopTour();
    inspect(undefined);
    if (mode.open) mode.toggleTime();
    enteredFull.current = !document.fullscreenElement;
    setMission(true);
    if (enteredFull.current)
      void root.current?.requestFullscreen?.().catch(() => {
        enteredFull.current = false;
      });
  }
  useEffect(() => {
    if (!mission) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement && !root.current?.querySelector(":popover-open")) resetMission();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [mission]);
  function chooseHealth(h?: Health) {
    stopTour();
    inspect(undefined);
    onlyUnplaced(false);
    search("");
    mode.filter(h);
  }
  const openMac: Inspect = (group, anchor) => {
    mode.pause();
    play(false);
    inspect({ names: group.map((m) => m.name), anchor });
  };

  function openRoute(route: (typeof routes)[number], anchor: SVGGElement) {
    mode.pause();
    play(false);
    globe.current?.connect(route.from, route.to);
    inspect({ names: route.macs.map((m) => m.name), anchor, flight: true });
  }

  function changeHost(host: Host) {
    if (host === selected) return;
    leave(window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches ? selected.id : undefined);
    choose(host.id);
  }
  function select(host: Host) {
    play(false);
    signals.manual();
    if (mission) setTarget(host.macs[0]?.name);
    const sidebar = root.current?.querySelector("aside");
    sidebar?.scrollTo?.({ top: 0 });
    if (selected.city && selected.city.id === host.city?.id) globe.current?.home();
    changeHost(host);
  }
  function step(direction: number, auto = false) {
    const next = index < 0 ? (direction > 0 ? 0 : places.length - 1) : (index + direction + places.length) % places.length;
    changeHost(places[next].hosts[0]);
    if (!auto) play(false);
  }
  const advance = useEffectEvent(() => step(1, true));
  const updatePins = useEffectEvent((initial = false) => {
    const pins = root.current?.querySelectorAll<HTMLElement>(".map-pin");
    if (pins) globe.current?.show(places, selected.city?.id, Array.from(pins), routes);
    if (initial) {
      globe.current?.time(at);
      globe.current?.tour(touring);
    }
  });

  const manual = useEffectEvent(() => {
    play(false);
    signals.manual();
  });
  const unavailable = useEffectEvent(() => fail(flat ? "map" : "globe"));
  const initialize = useEffectEvent((create: typeof createGlobe) => {
    if (!globe.current) {
      globe.current = create(root.current!, flat, manual, unavailable);
      if (globe.current) {
        fail(undefined);
        updatePins(true);
        globe.current.drift(mission && !signals.paused && !inspection);
      } else unavailable();
    } else globe.current.projection(flat);
  });
  useEffect(
    () => () => {
      globe.current?.dispose();
      globe.current = null;
    },
    [],
  );
  useEffect(() => {
    let disposed = false;
    if (!flat && !window.WebGL2RenderingContext) {
      queueMicrotask(() => {
        if (!disposed) unavailable();
      });
      return () => {
        disposed = true;
      };
    }
    import("./renderer")
      .then(({ createGlobe }) => {
        if (!disposed) initialize(createGlobe);
      })
      .catch(() => {
        if (!disposed) unavailable();
      });
    return () => {
      disposed = true;
    };
  }, [flat]);
  useEffect(() => {
    if (failed) {
      globe.current?.dispose();
      globe.current = null;
    }
    updatePins();
  }, [places, selected.id, failed, inspection, flat, mission]);
  useEffect(() => {
    globe.current?.drift(mission && !signals.paused && !inspection);
  }, [mission, signals.paused, inspection]);
  const focusedCity = selected.city?.id;
  useEffect(() => {
    if (mission && target && focusedCity) globe.current?.locate(focusedCity);
  }, [mission, target, focusedCity]);
  useEffect(() => {
    globe.current?.time(at, mode.playing);
  }, [at, mode.playing]);
  useEffect(() => {
    globe.current?.tour(touring);
    if (!touring) return;
    const timer = setInterval(advance, 5200);
    const stop = () => {
      if (document.hidden) play(false);
    };
    document.addEventListener("visibilitychange", stop);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [touring, flat]);
  useEffect(() => {
    const sync = () => tick(new Date());
    sync();
    const timer = setInterval(sync, 15000);
    const changed = () => {
      const on = document.fullscreenElement === root.current;
      expand(on);
      if (!on) resetMission();
    };
    document.addEventListener("fullscreenchange", changed);
    return () => {
      clearInterval(timer);
      document.removeEventListener("fullscreenchange", changed);
    };
  }, []);

  return (
    <div
      className="fleet-globe"
      ref={root}
      data-health-mode={mode.health}
      data-replay={replay}
      data-full={expanded || mission}
      data-mission={mission}
    >
      <div className="map-stage">
        <div className="layer-drawer" data-open={mode.health} inert={!mode.health}>
          <div>
            <HealthKey mode={mode} fleet={scene} select={chooseHealth} />
          </div>
        </div>
        <section className="space" data-flat={flat} aria-label={title}>
          <canvas data-stars aria-hidden />
          <canvas
            data-earth
            aria-hidden={flat || failed}
            tabIndex={!flat && !failed ? 0 : -1}
            aria-label="Rotate Earth with arrow keys, zoom with plus and minus, reset with Home"
          />
          <canvas
            data-map
            aria-hidden={!flat || failed}
            tabIndex={flat && !failed ? 0 : -1}
            aria-label="Pan the map with arrow keys, zoom with plus and minus, reset with Home"
          />
          <canvas data-paths aria-hidden />
          <MapLayers mode={mode} stopTour={stopTour}>
            <button aria-label="Mission Control" title="Mission Control" onClick={enterMission}>
              <Radio />
              <span>Mission Control</span>
            </button>
          </MapLayers>
          {(expanded || mission) && <FleetViews view={view} fullscreen />}
          {!failed && (
            <svg className="lease-lines" data-touring={touring} aria-hidden={touring}>
              {routes.map(({ from, to, macs: group }, i) => {
                const id = pathID + "-lease-" + i;
                const label = `Lease from ${places[from].city} to ${places[to].city}, ${group.map((m) => m.name).join(", ")}`;
                return (
                  <g
                    key={places[from].id + "/" + places[to].id}
                    className="lease-route"
                    data-selected={!!inspection?.flight && group.some((mac) => inspection.names.includes(mac.name))}
                    tabIndex={touring ? -1 : 0}
                    role="button"
                    aria-label={label}
                    aria-haspopup="dialog"
                    onClick={(event) => openRoute(routes[i], event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        openRoute(routes[i], event.currentTarget);
                      }
                    }}
                  >
                    <title>{label}</title>
                    <path id={id} pathLength="100" className="route-hit" />
                    <use href={"#" + id} className="route-line" />
                    <use href={"#" + id} className="route-tail" />
                    <use href={"#" + id} className="route-head" />
                  </g>
                );
              })}
            </svg>
          )}
          <div className="caption">
            <h2>
              {title}
              {mission && <span className="on-air">LIVE</span>}
              {replay && <span className="replay-flag">Replay</span>}
              {flat && <small>{selected.city?.city ?? "Unplaced"}</small>}
            </h2>
            <p>
              {count(macs.length - missing)} mapped <span>·</span> {places.length} {places.length === 1 ? "location" : "locations"}
              {!!missing && (
                <>
                  {" "}
                  <span>·</span>{" "}
                  <button
                    aria-pressed={unplaced}
                    onClick={() => {
                      if (!unplaced) select(list.find((h) => !h.city && h.macs.length)!);
                      onlyUnplaced(!unplaced);
                      search("");
                      play(false);
                      directory.current?.scrollIntoView({ block: "nearest" });
                    }}
                  >
                    {missing} unplaced
                  </button>
                </>
              )}
            </p>
            <div className="orbit-key">
              <span>
                <i />
                Hosted
              </span>
              <button
                type="button"
                className="lease-index"
                aria-haspopup="dialog"
                disabled={!leaseCount}
                onClick={(event) =>
                  openMac(
                    macs.filter((m) => !!m.borrower),
                    event.currentTarget,
                  )
                }
              >
                <LeaseLight />
                {leaseCount} leased
              </button>
            </div>
          </div>
          {failed ? (
            <p className="map-note" role="status">
              {flat ? "2D view unavailable." : "3D view unavailable. Try 2D above."} Browse the hosts and Macs in the directory.
            </p>
          ) : (
            <>
              {places.map((place) => {
                const active = selected.city?.id === place.id;
                const host = active ? selected : place.hosts[0];
                const event = flash && featured?.city?.id === place.id ? flash : undefined;
                const next = place.hosts[active ? (place.hosts.indexOf(host) + 1) % place.hosts.length : 0];
                return (
                  <div
                    key={place.id}
                    className="map-pin"
                    data-signal={event?.signal}
                    hidden
                    data-leased={!!host.leases.length}
                    data-active={active}
                  >
                    {event && (
                      <svg key={event.id} className="wave" viewBox="0 0 100 100" aria-hidden>
                        <circle cx="50" cy="50" r="46" vectorEffect="non-scaling-stroke" />
                      </svg>
                    )}
                    <Network
                      welcome={event?.signal === "join" ? event.name : undefined}
                      host={host}
                      compact={!active}
                      inspect={openMac}
                      selected={inspecting}
                    >
                      <Portrait host={host} />
                    </Network>
                    <button
                      type="button"
                      className="pin-target"
                      aria-pressed={active}
                      aria-label={[
                        place.city,
                        localTime(host, now),
                        ...[host, ...place.hosts.filter((h) => h !== host)].map(
                          (h) => h.name + ", " + h.macs.length + " hosted, " + h.leases.length + " leased",
                        ),
                      ].filter(Boolean).join(", ")}
                      onClick={() => select(next)}
                    >
                      {place.hosts.length > 1 && (
                        <span className="stack">
                          <Portrait host={place.hosts[(place.hosts.indexOf(host) + 1) % place.hosts.length]} />
                        </span>
                      )}
                      <span className="tag">
                        {place.city}{" "}
                        <Sky host={host} now={now} />{" "}
                        <small>{host.name}</small>{" "}
                        <span className="pin-count">
                          {host.macs.length} hosted{" "}
                          {!!host.leases.length && (
                            <b>
                              <LeaseLight />
                              {host.leases.length} leased
                            </b>
                          )}
                        </span>
                      </span>
                    </button>
                  </div>
                );
              })}
              {!places.length && (
                <div className="map-note">
                  {!macs.length
                    ? isolate
                      ? "No Macs match this status."
                      : filtered && !replay ? "No Mac fits these filters." : "No Macs enrolled at this time."
                    : "No locations shared yet."}
                  {isolate && (
                    <button className="ml-2 text-link underline" onClick={() => chooseHealth()}>
                      Show all
                    </button>
                  )}
                  {canPlace && (
                    <button
                      className="ml-2 text-link underline"
                      onClick={() => {
                        search("");
                        select(canPlace);
                        root.current?.querySelector(".profile")?.scrollIntoView({ block: "nearest" });
                      }}
                    >
                      Find Macs I can place
                    </button>
                  )}
                </div>
              )}
              {places.length > 1 && (
                <div className="tour">
                  <button
                    aria-pressed={touring}
                    className="play"
                    onClick={() => {
                      mode.pause();
                      if (index === -1) step(1, true);
                      play(!touring);
                    }}
                  >
                    {touring ? <Pause size={15} /> : <Play size={15} />} {touring ? "Pause tour" : "World tour"}
                  </button>
                  <button aria-label="Previous location" onClick={() => step(-1)}>
                    <ChevronLeft />
                  </button>
                  <button aria-label="Next location" onClick={() => step(1)}>
                    <ChevronRight />
                  </button>
                </div>
              )}
              <div className="hint">
                <Hand size={15} /> Drag to {flat ? "pan" : "rotate"}
              </div>
              <div className="zoom">
                <button aria-label={flat ? "Recenter map" : "Recenter globe"} onClick={() => globe.current?.home()}>
                  <Crosshair />
                </button>
                <button aria-label="Zoom out" onClick={() => globe.current?.zoom(0.8)}>
                  <Minus />
                </button>
                <button aria-label="Zoom in" onClick={() => globe.current?.zoom(1.25)}>
                  <Plus />
                </button>
              </div>
            </>
          )}
          {flash && featured && (
            <div className="signal-toast" key={flash.id} data-signal={flash.signal} role="status">
              <b>{flash.signal === "join" ? "Welcome to the Fleet" : flash.text}</b>
              <span>
                {modelOf(featured)} · {featured.city?.city ?? featured.name}
              </span>
            </div>
          )}
          <button
            className="expand"
            aria-label={expanded ? "Exit full screen" : "Full screen"}
            onClick={() => {
              if (expanded) void document.exitFullscreen();
              else void root.current?.requestFullscreen?.();
            }}
          >
            {expanded ? <Minimize /> : <Maximize />}
          </button>
        </section>
        <div className="layer-drawer" data-open={mode.open} inert={!mode.open}>
          <div>
            <TimeMachine mode={mode} stopTour={stopTour} />
          </div>
        </div>
      </div>

      {mission ? (
        <Mission
          stats={stats}
          signals={signals}
          observed={observed}
          live={macs}
          filtered={filtered || !!isolate}
          selected={target}
          exit={leaveMission}
          onFocus={(mac, anchor) => {
            signals.manual();
            inspect(undefined);
            visit(mac);
            if (!mac.city) openMac([mac], anchor);
          }}
        />
      ) : (
        <aside aria-label="Fleet hosts">
          <div className="profile-frame" hidden={!list.length}>
            {!!list.length &&
              (previous ? [selected, previous] : [selected]).map((host) => (
                <Profile
                  key={host.id}
                  selected={host}
                  locations={places}
                  inspect={openMac}
                  inspecting={inspecting}
                  term={term}
                  now={now}
                  exiting={host === previous}
                  onExit={() => leave(undefined)}
                  onEdit={(name) => {
                    play(false);
                    choose(name);
                  }}
                />
              ))}
          </div>
          <div className="directory" ref={directory}>
            <div className="heading">
              <h3>
                {unplaced ? "Unplaced" : "People"} <small>{visible.length}</small>
              </h3>
              {unplaced ? (
                <button onClick={() => onlyUnplaced(false)}>Show all</button>
              ) : myPin && !replay ? (
                <GlobeSetting personal name="My pin" lab={false} edit={{ device_id: "", ...myPin }} onEdit={() => play(false)} />
              ) : (
                <small>Local time</small>
              )}
            </div>
            <label className="search">
              <Search size={16} />
              <input
                type="search"
                value={term}
                aria-label="Find a host, city or Mac"
                placeholder="Find a host, city or Mac"
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <div className="roster">
              {visible.length ? (
                visible.map((h) => (
                  <button className="person" key={h.id} aria-pressed={h === selected} onClick={() => select(h)}>
                    <span className="person-face">
                      <Portrait host={h} />
                      {!!h.leases.length && <LeaseLight />}
                    </span>
                    <span>
                      <strong>{h.name}</strong>
                      <small>
                        {h.city?.city ?? "Unplaced"}
                        {h.macs.some((m) => m.basis === "profile") && " · Profile"}
                      </small>
                    </span>
                    <span>
                      <Sky host={h} now={now} />
                      <small>
                        {h.macs.length} hosted{!!h.leases.length && <b> · {h.leases.length} leased</b>}
                      </small>
                    </span>
                  </button>
                ))
              ) : (
                <p>No people match.</p>
              )}
            </div>
          </div>
          <footer>
            {replay ? "Current shared pins · Gaps in health data show as “No reading”" : "Host locations · Earth imagery by NASA"}
          </footer>
        </aside>
      )}
      {inspection && (
        <Details
          key={inspection.names.join("/")}
          inspection={inspection}
          macs={macs}
          people={list}
          at={at}
          pick={(name) => inspect({ ...inspection, name })}
          close={() => inspect(undefined)}
        />
      )}
    </div>
  );
}

// A host with two rings or a longer list needs a taller panel. Animate the
// frame while its content keeps its natural dimensions, even after a refresh.
function fitProfile(profile: HTMLDivElement | null) {
  if (!profile || typeof ResizeObserver === "undefined") return;
  const frame = profile.parentElement!;
  const observer = new ResizeObserver(() => {
    frame.style.height = profile.offsetHeight + "px";
  });
  observer.observe(profile);
  return () => observer.disconnect();
}

type ProfileProps = {
  locations: City[];
  inspect: Inspect;
  inspecting?: string;
  selected: Host;
  term: string;
  now?: Date;
  exiting: boolean;
  onExit: () => void;
  onEdit: (name: string) => void;
};

function Profile({ selected, locations, inspect, inspecting, term, now, exiting, onExit, onEdit }: ProfileProps) {
  const all = machinesOf(selected);
  const matching = all.filter((m) => matches({ ...selected, macs: [m], leases: [] }, term));
  const machines = matching.length ? matching : all;

  return (
    <div
      className="profile"
      ref={exiting ? undefined : fitProfile}
      inert={exiting}
      aria-hidden={exiting}
      onAnimationEnd={(e) => {
        if (exiting && e.target === e.currentTarget) onExit();
      }}
    >
      <div aria-live="polite" aria-atomic className="identity">
        <div className="portrait-network">
          <Network host={selected} inspect={inspect} selected={inspecting}>
            <Portrait host={selected} />
          </Network>
        </div>
        <div className="profile-meta">
          <div>
            <h3>{selected.name}</h3>
            <p>{selected.city ? selected.city.city + ", " + selected.city.country : "No location shared"}</p>
          </div>
          <div className="totals">
            <span>{selected.macs.length} hosted</span>
            <span>
              <LeaseLight idle={!selected.leases.length} />
              {selected.leases.length} leased
            </span>
          </div>
        </div>
      </div>
      {placementNote(selected) && <p className="basis">{placementNote(selected)}</p>}
      <div className="clock">
        {selected.city && (
          <span>
            <Sky host={selected} now={now} />
            {selected.city.state ? "State-level" : "local"}
          </span>
        )}
        {machines.length !== all.length && `${machines.length} of `}
        {count(all.length)}
      </div>
      <div className="machines">
        {!machines.length && <p className="no-machines">No Macs hosted or leased right now.</p>}
        {machines.map((m) => (
          <div className="machine" data-health={healthOf(m)} key={m.name} data-borrowed={selected.leases.includes(m)}>
            <Link href={"/macs/" + encodeURIComponent(m.name)}>
              <MacPicture picture={m.picture} />
              <span>
                <strong>{m.name}</strong>
                <small>{modelOf(m)}</small>
                {m.borrower && (
                  <small className="loan">
                    <LeaseLight />
                    {selected.leases.includes(m)
                      ? selected.macs.includes(m)
                        ? "Hosted and leased here"
                        : m.host
                          ? "Hosted by @" + m.host
                          : m.lab
                            ? "Lab-owned"
                            : "Volunteer unknown"
                      : "Leased by @" + m.borrower}
                  </small>
                )}
                {selected.leases.includes(m) && m.until && <small>Until {m.until}</small>}
              </span>
              <FleetState words={m.state} cls={m.stateClass} />
            </Link>
            {m.edit && selected.macs.includes(m) && (
              <GlobeSetting onEdit={() => onEdit(m.name)} name={m.name} edit={m.edit} lab={m.lab} compact={!!m.city} locations={locations} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
