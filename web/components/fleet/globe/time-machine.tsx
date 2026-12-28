import { useRouter } from "next/navigation";
import { query, type View } from "@/lib/fleet/list";
import { Activity, History, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { GlobeMac } from "@/lib/fleet/globe";
import { binsOf, changesOf, changeTime, day, type Health, healthNames, healthOf, statuses, upperBound } from "@/lib/fleet/playback";

const ranges = [1, 7, 30] as const;
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
const stamp = (ms: number) => date.format(ms) + " · " + clock.format(ms) + " UTC";

export function usePlayback(macs: GlobeMac[], observed: string, view: View) {
  const [health, light] = useState(false);
  const [isolate, filter] = useState<Health>();
  const router = useRouter();
  const open = !!view.history;
  const [days, range] = useState<number>(1);
  const [speed, rate] = useState(1);
  const [playing, run] = useState(false);
  const [position, seek] = useState<{ at: number; to: number }>();
  // Freeze the window while scrubbing, even as new live readings arrive.
  const to = position?.to ?? Date.parse(observed);
  const from = to - days * day;
  const at = open ? position?.at : undefined;
  const changes = useMemo(() => (open ? changesOf(macs, from, to) : []), [macs, open, from, to]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      // Give longer ranges room for the sun to travel and short
      // Leases to appear. At 1× the last day takes one minute.
      const duration = 60000 * Math.sqrt((to - from) / day);
      const increment = ((now - last) * (to - from) * speed) / duration;
      last = now;
      seek((current) => current && { to, at: Math.min(to, current.at + increment) });
    }, 80);
    const pause = () => {
      if (document.hidden) run(false);
    };
    document.addEventListener("visibilitychange", pause);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", pause);
    };
  }, [playing, from, to, speed]);

  function live() {
    run(false);
    seek(undefined);
  }
  useEffect(() => {
    if (at !== undefined && at >= to) {
      const id = requestAnimationFrame(live);
      return () => cancelAnimationFrame(id);
    }
  }, [at, to]);

  function jump(time: number) {
    run(false);
    seek(time < to ? { to, at: Math.max(from, time) } : undefined);
  }
  function changeRange(n: number) {
    range(n);
    if (at !== undefined) seek({ to, at: Math.max(to - n * day, at) });
  }
  function togglePlay() {
    if (at === undefined) seek({ to, at: from });
    run(!playing);
  }
  function toggleTime() {
    if (open) live();
    router.replace("/fleet" + query({ ...view, history: !open }), { scroll: false });
  }
  return {
    open,
    toggleTime,
    health,
    toggleHealth: () => {
      light(!health);
      filter(undefined);
    },
    isolate: at !== undefined && (isolate === "macos" || isolate === "switching") ? undefined : isolate,
    filter,
    days,
    changeRange,
    speed,
    cycle: () => rate(speed === 4 ? 0.5 : speed * 2),
    at,
    to,
    from,
    jump,
    playing,
    pause: () => run(false),
    live,
    togglePlay,
    changes,
  };
}

type Playback = ReturnType<typeof usePlayback>;

export function MapLayers({ mode, stopTour, children }: { mode: Playback; stopTour: () => void; children: React.ReactNode }) {
  return (
    <div className="map-layers">
      <button aria-label="Health" aria-pressed={mode.health} onClick={mode.toggleHealth} title="Fleet health">
        <Activity />
        <span>Health</span>
      </button>
      <button
        aria-label="Time Machine"
        aria-expanded={mode.open}
        onClick={() => {
          stopTour();
          mode.toggleTime();
        }}
        title="Time Machine"
      >
        <History />
        <span>Time Machine</span>
      </button>
      {children}
    </div>
  );
}

export function HealthKey({ mode, fleet, select }: { mode: Playback; fleet: GlobeMac[]; select: (h?: Health) => void }) {
  const counts = new Map<Health, number>();
  for (const m of fleet) {
    const h = healthOf(m);
    counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  return (
    <div className="health-key" role="group" aria-label="Filter by health">
      <button onClick={() => select()} aria-pressed={!mode.isolate}>
        All <b>{fleet.length}</b>
      </button>
      {statuses.map(
        (h) =>
          (!["unknown", "macos", "switching"].includes(h) || counts.has(h) || h === mode.isolate) && (
            <button
              key={h}
              data-health={h}
              aria-label={healthNames[h] + ", " + (counts.get(h) ?? 0)}
              title={healthNames[h]}
              aria-pressed={mode.isolate === h}
              onClick={() => select(mode.isolate === h ? undefined : h)}
            >
              <i />
              <span>{healthNames[h]}</span>
              <b>{counts.get(h) ?? 0}</b>
            </button>
          ),
      )}
    </div>
  );
}

const layers = ["leased", "running", "available", "attention", "offline", "joined"] as const;

const Histogram = memo(function Histogram({ changes, from, to }: Pick<Playback, "changes" | "from" | "to">) {
  const bars = binsOf(changes, from, to, 160);
  const max = Math.max(1, ...bars.map((bar) => bar.count));
  return (
    <svg aria-hidden className="activity-bars" viewBox="0 0 800 40" preserveAspectRatio="none">
      {bars.map(({ count, totals }, i) => {
        const height = 6 + 33 * Math.sqrt(count / max);
        if (!count) return <rect key={i} x={5 * i} y="38" width="3.5" height="2" rx="1" data-health="unknown" />;
        let y = 40;
        return (
          <g key={i}>
            {layers.map((kind) => {
              const n = totals.get(kind);
              if (!n) return null;
              const h = (height * n) / count;
              y -= h;
              return <rect key={kind} x={5 * i} y={y} width="3.5" height={h} rx=".8" data-health={kind} />;
            })}
          </g>
        );
      })}
    </svg>
  );
});

export function TimeMachine({ mode, stopTour }: { mode: Playback; stopTour: () => void }) {
  const { at, from, to, changes, days, playing, jump } = mode;
  const tip = useRef<HTMLOutputElement>(null);
  const cursor = Math.floor(at ?? to);
  const index = upperBound(changes, cursor, changeTime);
  const current = changes[index - 1];
  const prior = changes[upperBound(changes, cursor - 1, changeTime) - 1];
  const next = changes[index];
  const live = at === undefined;
  function preview(event: React.PointerEvent<HTMLInputElement>) {
    if (!tip.current || event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(rect.width - 14, Math.max(0, event.clientX - rect.left - 7));
    const time = Math.round(from + ((to - from) * x) / (rect.width - 14));
    const change = changes[upperBound(changes, time, changeTime) - 1];
    const el = tip.current;
    el.hidden = false;
    el.textContent = stamp(time) + (change ? "\n" + change.text : "");
    el.style.left = Math.min(rect.width - 14 - el.offsetWidth, Math.max(0, x - el.offsetWidth / 2)) + "px";
  }
  return (
    <section className="time-machine" aria-label="Fleet playback">
      <div className="replay-top">
        <div className="transport">
          <button aria-label="Previous event" title="Previous event" disabled={!prior} onClick={() => prior && jump(prior.time)}>
            <SkipBack />
          </button>
          <button
            className="replay-play"
            aria-label={playing ? "Pause playback" : "Play history"}
            disabled={!changes.length}
            onClick={() => {
              stopTour();
              mode.togglePlay();
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <button aria-label="Next event" title="Next event" disabled={!next} onClick={() => next && jump(next.time)}>
            <SkipForward />
          </button>
          <button className="speed" title="Playback speed" aria-label={"Playback speed " + mode.speed + "×"} onClick={mode.cycle}>
            {mode.speed}×
          </button>
        </div>
        <div className="replay-readout">
          <strong>{stamp(cursor)}</strong>
          <small
            data-health={live ? undefined : current?.kind}
            title={live ? "Recorded state changes, Leases and joins" : current?.text}
          >
            {live ? changes.length.toLocaleString("en-US") + " recorded events" : (current?.text ?? "Start of window")}
          </small>
        </div>
        <div className="range-options" role="group" aria-label="History range">
          {ranges.map((n) => (
            <button key={n} aria-pressed={days === n} onClick={() => mode.changeRange(n)}>
              {n === 1 ? "24h" : n + "d"}
            </button>
          ))}
        </div>
        <button className="go-live" aria-pressed={live} title="Return to live Fleet" onClick={mode.live}>
          <i />
          Live
        </button>
        <button aria-label="Close Time Machine" className="close-time" onClick={mode.toggleTime}>
          <X />
        </button>
      </div>
      <div className="scrubber">
        <Histogram changes={changes} from={from} to={to} />
        <svg className="playhead" aria-hidden viewBox="0 0 1000 40" preserveAspectRatio="none">
          <rect width={1000 * ((cursor - from) / (to - from))} height="40" />
          <line x1={1000 * ((cursor - from) / (to - from))} x2={1000 * ((cursor - from) / (to - from))} y1="0" y2="40" />
        </svg>
        <input
          aria-label="Playback time"
          type="range"
          min={from}
          max={to}
          step={1000}
          value={cursor}
          aria-valuetext={stamp(cursor)}
          onPointerMove={preview}
          onPointerLeave={() => {
            if (tip.current) tip.current.hidden = true;
          }}
          onChange={(e) => {
            stopTour();
            jump(e.currentTarget.valueAsNumber);
          }}
        />
        <output ref={tip} hidden aria-hidden />
      </div>
      <div className="time-axis">
        {[0, 1, 2, 3, 4, 5, 6].map((n) => {
          const t = from + (n * (to - from)) / 6;
          return <span key={n}>{n === 6 ? "Now" : days === 1 ? clock.format(t).slice(0, 5) : date.format(t)}</span>;
        })}
      </div>
    </section>
  );
}
