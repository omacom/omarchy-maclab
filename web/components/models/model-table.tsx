import { Fragment, useRef, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { LabLink } from "@/components/results/bits";
import { coreSummary } from "@/lib/results/cores";
import { byChip } from "@/lib/chips";
import { at, configKey, declarations, evidence, matched, formatDate, hardware, sleep, type Point, type Row, type Selection } from "./support";
import styles from "./models.module.css";

const states: Record<string, [string, string]> = {
  works: ["✓", "Works"], partial: ["◐", "Partial"], fails: ["×", "Issue"], regression: ["↘", "Regression"],
  missing: ["×", "Missing"], unconfirmed: ["?", "Unconfirmed"], logged: ["●", "Mode logged"],
  "not-tested": ["–", "No result"], "not-applicable": ["·", "Not applicable"],
  listed: ["✓", "Enabled"], startup: ["↗", "Switched on at startup"], "startup-14": ["↗", "Switched on at startup (14.8.3 firmware only)"], "startup-hdmi": ["↗", "Switched on at startup (HDMI at boot only)"], disabled: ["◐", "Disabled"], absent: ["–", "No matching node"],
};
function Mark({ state = "not-tested", name, words = false }: { state?: string; name?: string; words?: boolean }) {
  const [glyph, label] = states[state] ?? ["?", state];
  const title = name ? `${name} · ${label}` : label;
  return (
    <span className={styles.mark} data-state={state} role={words ? undefined : "img"} aria-label={words ? undefined : title} title={title}>
      <span aria-hidden="true">{glyph}</span>{words && label}
    </span>
  );
}

const bins: Record<string, { label: string; title: string }> = {
  binned: { label: "Binned only", title: "Binned only · fewer active CPU or GPU cores" },
  mixed: { label: "Binned or full", title: "Sold with both binned and full-core chips" },
  full: { label: "Full cores", title: "Full-core only" },
  unknown: { label: "Unknown configuration", title: "Chip configuration unknown" },
};
const variant = (bin: string) => bins[bin] ?? bins.unknown;

function BinBadge({ bin }: { bin: string }) {
  if (bin === "full") return null;
  const { title } = variant(bin);
  return (
    <span className={styles.bin} data-bin={bin} title={title} aria-label={title} role="img">
      {bin === "mixed" || bin === "binned" ? "B" : "?"}
    </span>
  );
}

export function Key({ kernel, extended, unavailable, startupRules = false }: Pick<Selection, "kernel" | "extended"> & { unavailable: boolean; startupRules?: boolean }) {
  const marks = (keys: string[]) => keys.map(state => <Mark key={state} state={state} words />);
  return (
    <div className={styles.legend}>
      {!unavailable && kernel && <div className={styles.key}>
        {extended && <b>Kernel</b>}
        {marks(startupRules ? ["listed", "startup", "startup-14", "startup-hdmi", "disabled", "absent"] : ["listed", "disabled", "absent"])}
      </div>}
      {!unavailable && (!kernel || extended) && <div className={styles.key}>
        {kernel && <b>Testing</b>}
        {marks(["works", "partial", "fails", "regression", "unconfirmed", "not-tested", "logged"])}
      </div>}
      <div className={styles.key}>
        <span><BinBadge bin="binned" /> {bins.binned.label}</span>
        {extended && !kernel
          ? <span><BinBadge bin="unknown" /> Unknown cores</span>
          : <span><BinBadge bin="mixed" /> {bins.mixed.label}</span>}
        <span>Unmarked · Full cores</span>
      </div>
    </div>
  );
}

function Check({ row, point, feature }: { row: Row; point: Point; feature: typeof hardware[number] | typeof sleep[number] }) {
  const [id, short, full] = feature;
  const result = evidence(point, id);
  const name = checkNames[id] ?? short;
  const measurement = result?.Measurement;
  const value = id === "power.sleep-drain" ? measurement?.split(" over ")[0].replace("% per hour", "%/h") : measurement;
  const line = <>
    <Mark state={result?.State} name={full} />
    <span>{name}</span>
    {value && <span className={styles.reading}>{value}</span>}
  </>;
  if (!result) return <div className={styles.noCheck} title={`${full} · No result`}>{line}</div>;
  const sources = (result.Sources ?? []).flatMap(id => row.runs.get(id) ?? []);
  const label = states[result.State]?.[1] ?? result.State;
  const tentative = result.Tentative && (states[result.Tentative]?.[1] ?? result.Tentative);
  const hint = [full, label, tentative, measurement, result.Verified ? "Verified" : "Community",
    sources[0] && formatDate(sources[0].Day)].filter(Boolean).join(" · ");
  return (
    <details className={styles.checkDetail} name={`checks-${row.model.Board}`}>
      <summary title={hint}>
        {line}
        <ChevronRight size={12} aria-hidden />
      </summary>
      <div className={styles.sources}>
        <span>{full} · {label}{tentative && ` (${tentative})`}</span>
        {measurement && measurement !== value && <span>{measurement}</span>}
        {result.State === "logged" && <span>A timed wake was recorded. Actual sleep depth is unconfirmed.</span>}
        {sources.map(run => (
          <LabLink key={run.ID} href={`/reports/${encodeURIComponent(run.ID)}`}>
            {formatDate(run.Day)} · {run.Verified ? "Verified" : "Community"} · {run.Kernel || "Unknown kernel"}
          </LabLink>
        ))}
      </div>
    </details>
  );
}

const checkNames: Record<string, string> = {
  speakers: "Speakers", bluetooth: "Bluetooth", microphones: "Microphones",
  "sleep.wifi-after-resume": "Wi-Fi after wake", "sleep.thunderbolt-after-resume": "Thunderbolt after wake",
  "power.sleep-drain": "Battery drain",
};

function Detail({ row, point, kernel, day, unavailable }: { row: Row; point?: Point; kernel: boolean; day: string; unavailable: boolean }) {
  const { model, tree, config } = row;
  const bin = config?.Bin ?? model.Bin;
  const run = point && row.runs.get(point.Latest);
  const cores = run && coreSummary(run);
  const hasReports = model.History?.some(p => p.Day <= day) || (model.ReferenceSince && model.ReferenceSince <= day);
  const groups = row.book ? [hardware, sleep] : [hardware];
  return (
    <div className={styles.detail}>
      <div className={styles.between}>
        <div className={styles.summary}>
          <strong>{model.Board.toUpperCase()}</strong>
          <span title={variant(bin).title}>{variant(bin).label}</span>
          {config?.CPUCores && <span title={cores ? `Latest report · ${cores}` : undefined}>{config.CPUCores} CPU · {config.GPUCores} GPU</span>}
          {run && point && <span>{point.Reports} {point.Reports === 1 ? "report" : "reports"} · {point.Verified} Verified · {formatDate(run.Day)}</span>}
        </div>
        {hasReports && <LabLink href={`/models/${encodeURIComponent(model.Board)}`}>All builds and reports</LabLink>}
      </div>
      {kernel && !unavailable && !tree && <p>No matching board file in this package.</p>}
      {unavailable ? <p>Channel data is unavailable. Select All kernels in Testing to see published reports.</p> : point ? (
        <div className={styles.facts}>
          {groups.map(features => {
            const title = features === hardware ? "Hardware tests" : "Sleep & wake";
            return (
              <div key={title}>
                <h3>{title}</h3>
                {features.map(feature => <Check key={feature[0]} row={row} point={point} feature={feature} />)}
              </div>
            );
          })}
        </div>
      ) : <p>No matching Omarchy test through {formatDate(day)}. Hardware support is unknown.</p>}
      <details className={styles.technical}>
        <summary><ChevronRight size={13} aria-hidden />{run ? "Board and latest build" : "Board details"}</summary>
        <dl>
          <dt>Model</dt><dd>{model.Name} {row.cores}</dd>
          <dt>Chip</dt><dd>{row.chip} · {variant(bin).title}</dd>
          <dt>SoC</dt><dd>{model.SoC}</dd>
          {kernel && tree && <><dt>Device tree</dt><dd><code>{tree.SoC}-{tree.Board}.dtb</code></dd></>}
          {run && <>
            {cores && <><dt>Core counts</dt><dd>{cores}</dd></>}
            <dt>Kernel</dt><dd>{run.Kernel || "Unknown"}</dd>
            {run.Package && <><dt>Package</dt><dd>linux-aurora {run.Package}</dd></>}
            <dt>Omarchy</dt><dd>{run.Omarchy || "Unknown"}</dd>
            <dt>lab test</dt><dd>{run.Tool || "Unknown"}</dd>
          </>}
        </dl>
      </details>
    </div>
  );
}

type Props = {
  rows: Row[];
  state: Selection;
  day: string;
  change: (patch: Partial<Selection>) => void;
  unavailable: boolean;
};

function gapLabel(row: Row, day: string, state: Selection, unavailable: boolean) {
  if (unavailable) return "No channel data";
  if (state.channel !== "all") return "No test on this kernel";
  if (row.config) return "Untested";
  return row.model.ReferenceSince && row.model.ReferenceSince <= day ? "Reference only" : "No Omarchy report";
}

// A horizontal scroller would trap a sticky thead. Keep the
// semantic headings in the table and pin a matching strip outside it.
function Matrix({ label, headers, children }: {
  label: string;
  headers: ReactNode;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  return (
    <div className={styles.tableArea}>
      <div ref={strip} className={styles.pinned} aria-hidden="true">
        <table className={styles.table}><thead>{headers}</thead></table>
      </div>
      <div role="region" aria-label={label} tabIndex={0}
        className={styles.viewport}
        onScroll={event => {
          if (strip.current) strip.current.scrollLeft = event.currentTarget.scrollLeft;
        }}>
        <table className={styles.table}>
          <thead>{headers}</thead>
          {children}
        </table>
      </div>
    </div>
  );
}

export function ModelTable({ rows, state, day, change, unavailable }: Props) {
  if (!rows.length) return <p className={styles.empty}>No gaps for this selection.</p>;
  const { kernel, extended } = state;
  const book = rows[0].book;
  const configs = extended && !kernel;
  const candidates = rows.filter(row => row.model.Board === state.board);
  const selected = state.config && configs
    ? candidates.find(row => configKey(row) === state.config)
    : candidates.find(row => at(row, day)) ?? candidates[0];
  const main = extended ? hardware : kernel ? [] : hardware.slice(0, 4);
  const night = book ? (extended ? sleep : kernel ? [] : sleep.slice(0, 2)) : [];
  const tests = [...main, ...night];
  const columns = 1 + (kernel ? 5 : 0) + tests.length;
  const headers = (
    <tr className={styles.headers}>
      <th scope="col">Model{configs && <span className={styles.coreHeading} title="CPU cores / GPU cores">CPU / GPU</span>}</th>
      {kernel && <>{declarations.map(([id, short, name]) => <th scope="col" key={id} data-sleep={id === "Sleep"} title={`${name} in device tree`}>{short}</th>)}
        <th scope="col" className={styles.tested}>Tests</th></>}
      {tests.map(([id, short, name]) => (
        <th key={id} scope="col" data-sleep={night.some(([key]) => key === id)} title={name}>
          {short}{kernel && !night.some(([key]) => key === id) && " test"}
        </th>
      ))}
    </tr>
  );
  const groups = byChip(rows, row => row.chip);
  // Keep generations intact. All rows stay in reading order on a phone.
  const split = Math.floor(groups.length / 2);
  const parts = extended || groups.length === 1 ? [groups] : [groups.slice(0, split), groups.slice(split)];
  return (
    <div className={styles.tables} data-extended={extended} data-kernel={kernel} data-configs={configs}>
      {parts.map(part => (
        <Matrix key={part[0][0]} headers={headers}
          label={`${book ? "MacBook" : "Desktop"} support from ${part[0][0]} table`}>
          {part.map(([family, list]) => (
            <tbody key={family}>
              <tr className={styles.group}>
                <th scope="rowgroup" colSpan={columns}>
                  {family === "A18" ? "A18 Pro" : family}
                  <span>{state.gaps && !unavailable ? `${list.length} ${list.length === 1 ? "needs" : "need"} testing` : unavailable ? "Channel unavailable" : `${list.filter(row => matched(row) && at(row, day)).length} of ${list.filter(matched).length} with reports`}</span>
                </th>
              </tr>
              {list.map(row => {
                const id = row.model.Board;
                const point = at(row, day);
                const config = configKey(row);
                const key = config ? `${id}-${config}` : id;
                const bin = row.config?.Bin ?? row.model.Bin;
                const open = row === selected;
                const gap = gapLabel(row, day, state, unavailable);
                const toggle = () => change({ board: open ? "" : id, config: open ? "" : config });
                return (
                  <Fragment key={key}>
                    <tr id={`model-${key}`} data-board={id} data-config={config || undefined} data-open={open} className={styles.model} onClick={toggle}>
                      <th scope="row">
                        <button type="button" aria-expanded={open} title={config ? `${row.model.Name} · ${id.toUpperCase()} · ${variant(bin).title}` : row.model.Name}>
                          <ChevronRight aria-hidden size={13} />
                          <span>{book && <span className="sr-only">MacBook </span>}{row.label} <span className={styles.chip} title={variant(bin).title}>{row.chip}{!row.config && row.cores && ` ${row.cores}`}<BinBadge bin={bin} /></span></span>
                          <code className={extended && !config ? "max-sm:sr-only" : "sr-only"}> {id.toUpperCase()}</code>
                          {row.config && <span className={styles.corePair} title={variant(bin).title}>
                            {row.config.CPUCores
                              ? <>{row.config.CPUCores}<span className="sr-only"> CPU</span> / {row.config.GPUCores}<span className="sr-only"> GPU</span></>
                              : "Unknown"}
                          </span>}
                        </button>
                      </th>
                      {kernel && <>
                        {declarations.map(([key,,label]) => <td key={key} data-sleep={key === "Sleep"}>
                          {unavailable ? "–" : <Mark state={row.tree?.[key] || "absent"} name={`${label} in device tree`} />}
                        </td>)}
                        <td className={styles.tested}>{point ? `${point.Reports} ${point.Reports === 1 ? "run" : "runs"}` : unavailable || extended ? "–" : "No test"}</td>
                      </>}
                      {!point && tests.length > 0 ? <td colSpan={tests.length} className={styles.gap}>{gap}</td> :
                        tests.map(([key,,name]) => (
                          <td key={key} data-sleep={night.some(([id]) => id === key)}>
                            <Mark state={evidence(point, key)?.State} name={name} />
                          </td>
                        ))}
                    </tr>
                    {open && <tr><td colSpan={columns}><Detail row={row} point={point} kernel={kernel} day={day} unavailable={unavailable} /></td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          ))}
        </Matrix>
      ))}
    </div>
  );
}
