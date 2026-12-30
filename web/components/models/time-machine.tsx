import { ChevronLeft, ChevronRight } from "lucide-react";
import { epochDay, formatDate, isoDay, metrics, type Metric, type Selection } from "./support";
import styles from "./models.module.css";

type Props = {
  series: { day: string; count: number }[];
  day: string;
  total: number;
  metric: Metric;
  change: (patch: Partial<Selection>) => void;
};

export function TimeMachine({ series, day, total, metric, change }: Props) {
  const from = series[0].day;
  const today = series[series.length - 1].day;
  const start = epochDay(from);
  const end = epochDay(today);
  const selected = epochDay(day);
  const x = (n: number) => 1000 * (n - start) / Math.max(1, end - start);
  const y = (n: number) => 45 - 40 * n / Math.max(1, total);
  const previous = series.findLast(p => p.day < day);
  const next = series.find(p => p.day > day);
  const count = series.findLast(p => p.day <= day)?.count ?? 0;
  const monthAgo = series.findLast(p => epochDay(p.day) <= selected - 30);
  const delta = monthAgo && count - monthAgo.count;
  // This is the native date slider’s track. Keep the steps and marker
  // on the thumb’s exact scale, including on a single-day timeline.
  const path = `M0 ${y(series[0].count)} ` + series.slice(1).map(p => `H${x(epochDay(p.day))} V${y(p.count)}`).join(" ") + " H1000";
  function choose(date: string) {
    if (date >= from && date <= today) change({ date: date === today ? "" : date });
  }
  return (
    <section className={styles.timeline} aria-label="Time Machine">
      <div className={styles.measure}>
        <label className={styles.timeLabel} htmlFor="model-metric">MacBook progress</label>
        <select id="model-metric" value={metric} onChange={e => change({ metric: e.target.value as Metric })}>
          {Object.entries(metrics).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </div>
      <div className={styles.total} aria-live="polite">
        <strong>{count}</strong> / {total}
        <small>{delta === undefined ? "MacBooks" : `${delta > 0 ? "+" : ""}${delta} in 30 days`}</small>
      </div>
      <div className={styles.chart}>
        <svg viewBox="0 0 1000 50" preserveAspectRatio="none" aria-hidden="true">
          <path d={path + " V50 H0 Z"} fill="currentColor" opacity=".12" />
          <path d={path} fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="1.6" />
          <rect x={x(selected)} y="0" width={1000 - x(selected)} height="50" fill="var(--surface-card)" opacity=".64" />
          <line x1={x(selected)} x2={x(selected)} y1="0" y2="50" stroke="var(--text-primary)" vectorEffect="non-scaling-stroke" strokeWidth="2" />
        </svg>
        <input type="range" aria-label="Review support through date" min={start} max={end} value={selected}
          disabled={start === end} onChange={e => choose(isoDay(e.target.valueAsNumber))}
          aria-valuetext={`${formatDate(day)}, ${count} of ${total} MacBooks, ${metrics[metric]}`} />
        <div className={styles.dates}><span>{formatDate(from)}</span><span>Today</span></div>
      </div>
      <div className={styles.dateControl}>
        <div>
          <button type="button" aria-label="Earlier report day" disabled={!previous} onClick={() => previous && choose(previous.day)}><ChevronLeft size={16} /></button>
          <input type="date" aria-label="Through date (UTC)" min={from} max={today} value={day} onChange={e => choose(e.target.value)} />
          <button type="button" aria-label="Later report day" disabled={!next} onClick={() => next && choose(next.day)}><ChevronRight size={16} /></button>
        </div>
        <button type="button" disabled={day === today} onClick={() => choose(today)}>{day === today ? "Latest · UTC" : "Back to latest"}</button>
      </div>
    </section>
  );
}
