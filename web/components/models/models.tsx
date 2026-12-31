"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, History, Laptop, Monitor } from "lucide-react";
import { Key, ModelTable } from "./model-table";
import { TimeMachine } from "./time-machine";
import { address, at, channels, counts, formatDate, progress, rowsFor, selection, testingRows, matched, type Board, type Channel, type Release, type Selection } from "./support";
import styles from "./models.module.css";

type Props = {
  signedIn?: boolean;
  models: Board[];
  releases: Release[];
  today: string;
  agreement: number;
  initial: Record<string, string>;
};

function sameSelection(a: Selection, b: Selection) {
  return a.kernel === b.kernel && a.channel === b.channel && a.extended === b.extended &&
    a.gaps === b.gaps && a.desktops === b.desktops && a.date === b.date &&
    a.metric === b.metric && a.board === b.board && a.config === b.config;
}

export function Models({ signedIn = false, models, releases, today, agreement, initial }: Props) {
  const [prevInitial, setPrevInitial] = useState(initial);
  const [state, setState] = useState(() => selection(initial));
  const [timelineOpen, setTimelineOpen] = useState(false);
  if (prevInitial !== initial) {
    setPrevInitial(initial);
    const next = selection(initial);
    if (!sameSelection(state, next)) {
      setState(next);
      setTimelineOpen(false);
    }
  }
  function change(patch: Partial<Selection>) {
    const next = { ...state, ...patch };
    if (!signedIn) next.gaps = false;
    if (next.kernel || !next.extended || !next.board) next.config = "";
    setState(next);
    window.history.replaceState(null, "", address(new URL(window.location.href), next));
  }
  const { kernel, metric, extended } = state;
  // A shared gap link must not leave a signed-out visitor stuck in a filtered view.
  const gaps = signedIn && state.gaps;
  // Kernel needs one concrete package. Only an explicit choice filters Testing.
  const channel = kernel && state.channel === "all" ? "edge" : state.channel;
  const release = releases.find(r => r.Channel === channel);
  const unavailable = channel !== "all" && !release;
  const rows = useMemo(() => rowsFor(models, channel, release), [models, channel, release]);
  const start = selection(initial).date;
  const series = useMemo(() => progress(rows, metric, today, start), [rows, metric, today, start]);
  const day = state.date && state.date <= today && state.date >= series[0].day ? state.date : today;
  const split = extended && !kernel;
  const display = split ? testingRows(rows, channel, day, release) : rows;
  const books = display.filter(row => row.book);
  const others = display.filter(row => !row.book);
  const known = books.filter(matched);
  const unassigned = books.filter(row => !matched(row)).reduce((sum, row) => sum + (at(row, day)?.Reports ?? 0), 0);
  const tested = known.filter(row => at(row, day));
  const verified = tested.filter(row => counts(at(row, day), "verified"));
  const deep = tested.filter(row => counts(at(row, day), "deep"));
  const visible = (row: typeof rows[number]) => !gaps || unavailable || !at(row, day);
  const props = { state: { ...state, channel, gaps }, change, day, unavailable };
  const showing = channel === "all" ? "all kernels" : channels[channel];
  const startupApplied: boolean | undefined = release?.StartupRules;
  const hasStartupMark = (release?.Trees ?? []).some(tree =>
    [tree.GPU, tree.Display, tree.WiFi, tree.Sleep].some(v => v.startsWith("startup")),
  );
  const showStartupLegend = startupApplied ?? hasStartupMark;
  return (
    <div className={styles.page}>
      <div className={styles.heading}>
        <h1 className="text-page-title">Models</h1>
        {!unavailable && (
          <button type="button" className={styles.historyToggle} aria-expanded={timelineOpen}
            aria-controls="model-history" onClick={() => setTimelineOpen(open => !open)}>
            <History size={15} aria-hidden /> Time Machine
            {day !== today && <time dateTime={day}>{formatDate(day)}</time>}
            <ChevronDown size={14} aria-hidden />
          </button>
        )}
        <div className={styles.controls}>
          <div role="group" aria-label="Source of evidence" className={styles.switcher}>
            <button type="button" aria-pressed={kernel} onClick={() => change({ kernel: true })}>Kernel</button>
            <button type="button" aria-pressed={!kernel} onClick={() => change({ kernel: false })}>Testing</button>
          </div>
          <select aria-label="Kernel channel" value={channel} onChange={e => change({ channel: e.target.value as Channel })}>
            {Object.entries(channels).filter(([id]) => !kernel || id !== "all").map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <label className={styles.check}>
            <input type="checkbox" checked={extended} onChange={e => change({ extended: e.target.checked })} />
            Extended
          </label>
        </div>
      </div>
      {release && (
        <div className={styles.release}>
          <div><b>linux-aurora {release.Version}</b> <span>Kernel <code>{release.Kernel}</code></span></div>
          <span className={release.Stale ? styles.warn : ""}>{release.Stale ? "Refresh failed · Last checked " : "Checked "}{formatDate(release.Checked)}</span>
        </div>
      )}
      {unavailable ? <p role="status" className={styles.warn}>{showing} package data is unavailable. Test coverage for this channel is unknown.</p> : (
        <div id="model-history" hidden={!timelineOpen}>
          {timelineOpen && <TimeMachine series={series} metric={metric} day={day} total={rows.filter(row => row.book).length} change={change} />}
        </div>
      )}
      {channel !== "all" && release && <p className={styles.context}>
        {kernel && (startupApplied === true
          ? (release.Aura
            ? `Kernel icons show device tree settings, including nodes switched on at startup (aura ${release.Aura}). `
            : "Kernel icons show device tree settings, including nodes switched on at startup. ")
          : startupApplied === false
            ? (release.Aura
              ? `Kernel icons show packaged device tree settings only (startup rules not applied for aura ${release.Aura}). `
              : "Kernel icons show packaged device tree settings only (no aura package in this channel). ")
            : "Kernel icons show device tree settings for this channel. ")}
        Tests match this package and running kernel through {formatDate(day)} UTC.
      </p>}
      <section id="lineup" aria-labelledby="books-heading">
        <div className={styles.between}>
          <h2 id="books-heading"><Laptop aria-hidden size={19} /> MacBooks <span>{split ? `${known.length} configurations` : `${books.length} models`}</span></h2>
          {!unavailable && <div className={styles.stats} aria-live="polite">
            {kernel && <span><b>{books.filter(row => row.tree).length}</b> board files</span>}
            <span><b>{tested.length}</b> with reports</span>
            <span><b>{verified.length}</b> with Verified runs</span>
            {!kernel && <span><b className={styles.blue}>{deep.length}</b> logged deep sleep</span>}
            {signedIn && <button type="button" aria-pressed={gaps} onClick={() => change({ gaps: !gaps })}>
              <b>{known.length - tested.length}</b> {known.length - tested.length === 1 ? "needs" : "need"} testing{gaps && " · Show all"}
            </button>}
          </div>}
        </div>
        {split && !unavailable && unassigned > 0 && <p className={styles.unmatched}>
          {unassigned} {unassigned === 1 ? "report has" : "reports have"} an unknown configuration. These count toward board coverage only.
        </p>}
        <Key kernel={kernel} extended={extended} unavailable={unavailable} startupRules={showStartupLegend} />
        {!unavailable && !kernel && <p className={styles.context}>Sleep dots show the mode logged at suspend and a timed wake. Actual sleep depth is unconfirmed.</p>}
        {!models.some(model => model.History?.length) && <p className={styles.empty}>No reports yet.</p>}
        <ModelTable rows={books.filter(visible)} {...props} />
      </section>
      <section aria-labelledby="desktops-heading" className={styles.desktops}>
        <h2 id="desktops-heading">
          <button type="button" onClick={() => change({ desktops: !state.desktops })} aria-expanded={state.desktops}>
            <ChevronRight aria-hidden size={16} /><Monitor aria-hidden size={17} /> Desktops
            <span>{unavailable ? `${others.length} models` : `${others.filter(row => matched(row) && at(row, day)).length} of ${others.filter(matched).length}${split ? " configurations" : ""} with reports`}</span>
          </button>
        </h2>
        {state.desktops && <ModelTable rows={others.filter(visible)} {...props} />}
      </section>
      <p className={styles.foot}>Published Omarchy reports through {formatDate(day)} UTC · {showing} · Current model list.
        {" "}Verified runs count on their own. Community results need agreement from {agreement} machines.
        {" "}Open a model for dates, kernel versions and source reports. {split && "Time Machine counts boards."}</p>
    </div>
  );
}
