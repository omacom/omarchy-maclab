import { ArrowUpRight, Activity, AudioLines, Check, Laptop, Pause, Play, Radio, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import Link from "@/components/link";
import { arrivals, feedOf, type EventLine, type Signal, type totals } from "@/lib/fleet/activity";
import { modelOf, type GlobeMac } from "@/lib/fleet/globe";
import "./mission.css";

export type Stats = ReturnType<typeof totals>;
type Options = {
  live: GlobeMac[];
  observed: string;
  replay: boolean;
  mission: boolean;
  focus: (event: EventLine) => void;
  blocked: boolean;
};

// One short, non-musical notification. No audio context before a user gesture.
function cue(ctx: AudioContext, signal: Signal) {
  if (ctx.state !== "running") return;
  const t = ctx.currentTime,
    wave = ctx.createOscillator(),
    volume = ctx.createGain();
  wave.frequency.setValueAtTime(signal === "fail" ? 320 : 550, t);
  wave.frequency.exponentialRampToValueAtTime(signal === "fail" ? 115 : signal === "join" ? 1450 : 870, t + 0.13);
  volume.gain.setValueAtTime(0, t);
  volume.gain.linearRampToValueAtTime(0.035, t + 0.015);
  volume.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  wave.connect(volume).connect(ctx.destination);
  wave.start(t);
  wave.stop(t + 0.24);
}

export function useSignals({ live, observed, replay, mission, focus, blocked }: Options) {
  const feed = useMemo(() => feedOf(live), [live]);
  const previous = useRef<{ feed: EventLine[]; time: number } | null>(null);
  const [sound, enable] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const [paused, pause] = useState(false);
  const [queue, enqueue] = useState<EventLine[]>([]);
  const flash = queue[0];
  const [error, setError] = useState(false);
  const quietUntil = useRef(0);
  const show = useEffectEvent((event: EventLine) => {
    if (replay || document.hidden) return;
    if (mission && !blocked && !paused && performance.now() >= quietUntil.current) {
      focus(event);
      quietUntil.current = performance.now() + 4200;
    }
    if (event.signal !== "job" && mission && sound && audio.current) cue(audio.current, event.signal);
  });
  const collect = useEffectEvent((events: EventLine[]) => {
    if (replay || document.hidden) {
      if (queue.length) enqueue([]);
      return;
    }
    const visible = new Set(feed.map((event) => event.id));
    const next = queue.filter((event) => visible.has(event.id));
    for (const event of events) {
      if (["join", "pass", "fail"].includes(event.signal) && !next.some((e) => e.id === event.id)) next.push(event);
    }
    if (next.length || queue.length) enqueue(next);
    const running = events.find((e) => e.signal === "job");
    if (running && !next.length) show(running);
  });
  useEffect(() => {
    const before = previous.current;
    const time = Date.parse(observed);
    previous.current = { feed, time };
    if (before && time >= before.time) collect(arrivals(before.feed, feed, before.time, time));
  }, [feed, observed, replay]);
  useEffect(() => {
    if (flash) show(flash);
  }, [flash]);
  const more = queue.length > 1;
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => enqueue((items) => items.slice(1)), more ? 1500 : 4900);
    return () => clearTimeout(timer);
  }, [flash, more]);
  useEffect(() => () => { void audio.current?.close(); }, []);
  function toggleSound() {
    if (sound) {
      enable(false);
      return;
    }
    try {
      const ctx = (audio.current ??= new AudioContext());
      void ctx
        .resume()
        .then(() => {
          enable(true);
          cue(ctx, "pass");
        })
        .catch(() => setError(true));
    } catch {
      setError(true);
    }
  }
  return {
    feed,
    flash: replay ? undefined : flash,
    paused,
    pause,
    sound,
    toggleSound,
    error,
    manual() {
      quietUntil.current = performance.now() + 12000;
    },
    stop() {
      enable(false);
      pause(false);
      quietUntil.current = 0;
    },
  };
}

type Props = {
  stats: Stats;
  live: GlobeMac[];
  filtered: boolean;
  onFocus: (m: GlobeMac, anchor: Element) => void;
  exit: () => void;
  signals: ReturnType<typeof useSignals>;
  selected?: string;
  observed: string;
};
const utc = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
const eventTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

export function Mission({ stats, live, filtered, onFocus, exit, signals, selected, observed }: Props) {
  const { feed, paused, pause, sound, toggleSound, error } = signals;
  const [time, tick] = useState(() => Date.parse(observed));
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const percent = stats.count ? Math.round((100 * stats.busy) / stats.count) : 0;
  const machines = new Map(live.map((m) => [m.name, m]));
  const runs = useMemo(() => {
    const grouped: { event: EventLine; count: number }[] = [];
    for (const event of feed) {
      const latest = grouped.at(-1);
      if (latest && latest.event.name === event.name && event.signal === "pass" && latest.event.signal === "pass") {
        latest.count++;
      } else grouped.push({ event, count: 1 });
    }
    return grouped.slice(0, 28);
  }, [feed]);
  return (
    <aside className="mission" aria-label="Mission Control">
      <header>
        <Radio size={22} />
        <h2>Mission Control</h2>
        <button aria-label="Exit Mission Control" title="Exit Mission Control" onClick={exit}>
          <X size={19} />
        </button>
      </header>
      <div className="mission-clock">
        <span>
          {stats.busy} of {stats.count} Macs active
        </span>
        <time>{utc.format(time)} UTC</time>
      </div>
      <div className="metrics">
        <div>
          <strong>
            {percent}
            <small>%</small>
          </strong>
          <span>Utilization</span>
        </div>
        <div>
          <strong>{stats.jobs}</strong>
          <span>Running jobs</span>
        </div>
        <div title="Individual tests passed in visible jobs started in the last 24 hours">
          <strong>{stats.passed.toLocaleString("en-US")}</strong>
          <span>Tests passed · 24h</span>
        </div>
      </div>
      <div className="capacity" aria-label={stats.busy + " of " + stats.count + " Macs running jobs"}>
        {Array.from({ length: Math.min(60, stats.count) }, (_, i) => (
          <i key={i} data-on={i < Math.round((Math.min(60, stats.count) * percent) / 100)} />
        ))}
      </div>
      <div className="mission-mode">
        <button onClick={() => pause(!paused)} aria-pressed={!paused} aria-label="Automatic camera">
          {paused ? <Play /> : <Pause />}
          {paused ? "Camera paused" : "Auto camera"}
        </button>
        <button onClick={toggleSound} disabled={error} aria-label="Event sounds" aria-pressed={sound}>
          {sound ? <Volume2 /> : <VolumeX />}
          {error ? "Unavailable" : sound ? "Sound on" : "Sound off"}
        </button>
      </div>
      <h3>
        <Activity size={16} />
        Live activity {filtered && <small>Filtered</small>}
      </h3>
      <ol className="activity-feed" aria-live="polite" aria-relevant="additions">
        {runs.map(({ event: e, count }) => {
          const m = machines.get(e.name)!;
          const Icon = e.signal === "fail" ? X : e.signal === "pass" ? Check : e.signal === "join" ? Laptop : AudioLines;
          return (
            <li key={e.id} data-signal={e.signal} data-current={selected === e.name}>
              <button onClick={(event) => onFocus(m, event.currentTarget)} title={m.name + " · " + (m.city?.city ?? "Unplaced")}>
                <span className="feed-face">
                  {m.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.avatar} alt="" />
                  ) : m.host ? (
                    m.host.slice(0, 2).toUpperCase()
                  ) : (
                    <Laptop size={18} />
                  )}
                  <i>
                    <Icon size={11} />
                  </i>
                </span>
                <span className="feed-label">
                  <b>{count > 1 ? count + " jobs passed" : e.text}</b>
                  <span>
                    {modelOf(m, true)} · {m.host ? "@" + m.host : m.name}
                  </span>
                  <small>
                    {m.city?.city ?? "Unplaced"} ·{" "}
                    {Math.floor(e.time / 86400000) === Math.floor(time / 86400000)
                      ? utc.format(e.time).slice(0, 5)
                      : eventTime.format(e.time)}{" "}
                    UTC
                  </small>
                </span>
              </button>
              {e.job && (
                <Link
                  title="Open job"
                  aria-label={"Open " + (count > 1 ? "latest " : "") + "job " + e.job}
                  href={"/jobs/" + encodeURIComponent(e.job)}
                >
                  <ArrowUpRight size={16} />
                </Link>
              )}
            </li>
          );
        })}
        {!feed.length && <li className="empty-feed">Waiting for the next job or enrollment.</li>}
      </ol>
    </aside>
  );
}
