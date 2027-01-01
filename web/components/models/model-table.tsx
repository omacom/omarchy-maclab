import { Fragment, useRef, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { LabLink } from "@/components/results/bits";
import { coreSummary } from "@/lib/results/cores";
import { byChip } from "@/lib/chips";
import { at, configKey, declarations, evidence, matched, formatDate, hardware, sleep, type Evidence, type Point, type Release, type Row, type Selection } from "./support";
import { CellMark } from "./cell-mark";
import styles from "./models.module.css";

const states: Record<string, [string, string]> = {
  works: ["Pass", "Pass"], partial: ["◐", "Partial"], fails: ["×", "Issue"], regression: ["↘", "Regression"],
  missing: ["×", "Missing"], unconfirmed: ["?", "Unconfirmed"], logged: ["●", "Mode logged"],
  "not-tested": ["–", "No result"], "not-applicable": ["·", "Not applicable"],
  listed: ["○", "On in package"], disabled: ["Off", "Off in package"], absent: ["–", "No matching node"],
  unknown: ["?", "Unknown"],
  startup: ["↗", "May enable at startup"], "startup-14": ["↗", "Conditional startup"],
  "startup-hdmi": ["↗", "Conditional startup"], "startup-25g83": ["↗", "Conditional startup"],
};

const conditions: Record<string, string> = {
  "startup-14": "Requires supported 14.8.3 firmware",
  "startup-hdmi": "Requires active HDMI scanout at boot",
  "startup-25g83": "Firmware 26.6.2 (25G83) requires experimental opt-in",
};
const endpoints: Record<string, string> = {
  panel: "Built-in panel", external: "External display path", iboot: "iBoot display only",
  dcp: "Display controller without a panel", multiple: "Multiple display controller types without a panel",
};
function loaders(build: Pick<Release, "Aura" | "UBoot" | "BootPackage">) {
  return `Aura ${build.Aura || "unknown"} · U-Boot ${build.UBoot || "unknown"} · omarchy-mac-boot ${build.BootPackage || "unknown"}`;
}

function controllerHint({ tree }: Row, key: typeof declarations[number][0]) {
  const state = tree?.[key] || "";
  return [
    !tree && "No matching board file",
    key === "Display" && endpoints[tree?.DisplayEndpoint ?? ""],
    state.startsWith("startup") && "Off in package",
    conditions[state],
    state.startsWith("startup") && "Depends on successful boot checks and handoff",
    key === "Sleep" && "Actual sleep depth and wake require separate tests",
  ].filter(Boolean).join(" · ");
}

function Controller({ row, id, label }: { row: Row; id: typeof declarations[number][0]; label: string }) {
  const build = row.release && `linux-aurora ${row.release.Version} · ${loaders(row.release)}`;
  const detail = [controllerHint(row, id), row.tree && `${row.tree.SoC}-${row.tree.Board}.dtb`, build].filter(Boolean).join(" · ");
  return <Mark cell state={row.tree ? row.tree[id] || "absent" : "unknown"} name={label} detail={detail} />;
}

const defaults: Record<string, [string, string]> = {
  default: ["✓", "On by default"], "opt-in": ["Opt-in", "Opt-in"], varies: ["Varies", "Varies by CPU"],
  conditional: ["System FW 27+", "Requires system firmware from macOS 27+"], off: ["Off", "Off"], absent: ["–", "No controller"], unknown: ["?", "Unknown"],
};

function deepSleep({ tree, model, release }: Row) {
  const profile = release?.Defaults;
  const decision = profile?.DeepSleep?.[model.Board];
  if (!profile || release?.Stale || !tree || !decision || decision.SoC !== tree.SoC ||
      !decision.Firmware || !decision.Reason || (decision.State === "default" && tree.Sleep !== "listed")) {
    return { state: "unknown", glyph: "?", label: "Deep sleep · No verified default for this board" };
  }
  const [glyph, status] = defaults[decision.State] ?? defaults.unknown;
  const controller = states[tree.Sleep || "absent"]?.[1] ?? "Unknown";
  const label = [
    `Deep sleep · ${status}`, `Shipped startup firmware ${decision.Firmware}`, decision.Reason,
    `Sleep controller · ${controller} · ${tree.SoC}-${tree.Board}.dtb`,
  ].join("\n");
  return { state: decision.State, glyph, label };
}

function provenance(row: Row, result?: Evidence) {
  const sources = (result?.Sources ?? []).flatMap(id => row.runs.get(id) ?? []);
  const pairs = new Set(sources.flatMap(r => r.CPUCores && r.GPUCores && !r.CoreConflict ? [`${r.CPUCores}/${r.GPUCores}`] : []));
  const different = (key: "Aura" | "UBoot" | "BootPackage") =>
    row.release?.[key] && sources.some(r => r[key] && r[key] !== row.release?.[key]);
  const firmware = [...new Set(sources.map(r => r.StartupFirmware).filter(Boolean))];
  const note = [
    firmware.length > 0 && `Reported startup firmware ${firmware.join(", ")}`,
    pairs.size > 1 && `Multiple CPU/GPU pairs (${[...pairs].join(", ")})`,
    sources.some(r => !r.CPUCores || !r.GPUCores || r.CoreConflict) && "Unknown core configuration",
    new Set(sources.map(r => r.Kernel)).size > 1 && "Multiple kernels",
    (different("Aura") || different("UBoot")) && "Different loader from selected channel",
    different("BootPackage") && "Different omarchy-mac-boot package",
    sources.some(r => !r.Aura || !r.UBoot) && "Incomplete loader information",
    result?.State === "logged" && "Timed wake recorded. Actual sleep depth and manual overrides are unknown.",
  ].filter(Boolean).join(" · ");
  return { sources, note };
}

function Mark({ state = "not-tested", name, detail, words = false, cell = false }: { cell?: boolean; state?: string; name?: string; detail?: string; words?: boolean }) {
  const [glyph, label] = states[state] ?? ["?", state];
  const title = [name, label, detail].filter(Boolean).join(" · ");
  if (cell) return <CellMark state={state} glyph={glyph} label={title} />;
  if (words && (state === "works" || state === "disabled")) {
    return <span className={styles.mark} data-state={state}><span>{label}</span></span>;
  }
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
        {marks(startupRules ? ["listed", "startup", "disabled", "absent", "unknown"] : ["listed", "disabled", "absent", "unknown"])}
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
  const { sources, note } = provenance(row, result);
  const line = <>
    <Mark state={result?.State} name={full} detail={note} />
    <span>{name}</span>
    {value && <span className={styles.reading}>{value}</span>}
  </>;
  if (!result) return <div className={styles.noCheck} title={`${full} · No result`}>{line}</div>;
  const label = states[result.State]?.[1] ?? result.State;
  const tentative = result.Tentative && (states[result.Tentative]?.[1] ?? result.Tentative);
  const hint = [full, label, tentative, measurement, result.Verified ? "Verified" : "Community",
    sources[0] && formatDate(sources[0].Day), note].filter(Boolean).join(" · ");
  return (
    <details className={styles.checkDetail} name={`checks-${row.model.Board}`}>
      <summary title={hint}>
        {line}
        <ChevronRight size={12} aria-hidden />
      </summary>
      <div className={styles.sources}>
        <span>{full} · {label}{tentative && ` (${tentative})`}</span>
        {measurement && measurement !== value && <span>{measurement}</span>}
        {note && <span>{note}</span>}
        {sources.map(run => (
          <LabLink key={run.ID} href={`/reports/${encodeURIComponent(run.ID)}`}>
            {formatDate(run.Day)} · {run.Verified ? "Verified" : "Community"} · {run.Kernel || "Unknown kernel"}
            {coreSummary(run) && ` · ${coreSummary(run)}`}
            {run.StartupFirmware && ` · Startup firmware ${run.StartupFirmware}`}
            <br />{loaders(run)}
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

function Detail({ row, point, kernel, day, unavailable, stock }: { stock: boolean; row: Row; point?: Point; kernel: boolean; day: string; unavailable: boolean }) {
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
      {stock && <p>{deepSleep(row).label.split("\n").join(" · ")}</p>}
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
      {kernel && !unavailable && tree?.KnownGaps?.length ? (
        <div className={styles.knownGaps}>
          <h3>Known gaps{row.release?.Version ? ` in linux-aurora ${row.release.Version}` : ""}</h3>
          <ul>
            {tree.KnownGaps.map(item => (
              <li key={item.Area}>
                <strong>{item.Area}:</strong> {item.Detail}
                {item.Source && <span className={styles.gapSource}> ({item.Source})</span>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <details className={styles.technical}>
        <summary><ChevronRight size={13} aria-hidden />{run ? "Board and latest build" : "Board details"}</summary>
        <dl>
          <dt>Model</dt><dd>{model.Name} {row.cores}</dd>
          <dt>Chip</dt><dd>{row.chip} · {variant(bin).title}</dd>
          {model.Installer && <><dt>Installer tier</dt><dd>{model.Installer}</dd></>}
          {stock && row.release?.Defaults && <>
            <dt>Install image</dt><dd>{row.release.Defaults.Image}</dd>
            <dt>Policy</dt><dd>omarchy-mac {row.release.PolicyPackage} · sep-readonly</dd>
          </>}
          {row.release && <><dt>Channel packages</dt><dd>{loaders(row.release)}</dd></>}
          <dt>SoC</dt><dd>{model.SoC}</dd>
          {kernel && tree && <><dt>Device tree</dt><dd><code>{tree.SoC}-{tree.Board}.dtb</code></dd></>}
          {kernel && tree && declarations.map(([key, label]) => (
            <Fragment key={key}>
              <dt>{label}</dt>
              <dd>{[states[tree[key] || "absent"]?.[1], controllerHint(row, key)].filter(Boolean).join(" · ")}</dd>
            </Fragment>
          ))}
          {run && <>
            {cores && <><dt>Core counts</dt><dd>{cores}</dd></>}
            <dt>Kernel</dt><dd>{run.Kernel || "Unknown"}</dd>
            {run.Package && <><dt>Package</dt><dd>linux-aurora {run.Package}</dd></>}
            {run.StartupFirmware && <><dt>Reported startup firmware</dt><dd>{run.StartupFirmware}</dd></>}
            <dt>Reported packages</dt><dd>{loaders(run)}</dd>
            <dt>Omarchy</dt><dd>{run.Omarchy || "Unknown"}</dd>
            <dt>lab test</dt><dd>{run.Tool || "Unknown"}</dd>
          </>}
        </dl>
      </details>
    </div>
  );
}

type Props = {
  showDefaults: boolean;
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

export function ModelTable({ rows, state, day, change, unavailable, showDefaults }: Props) {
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
  const stock = kernel && book && showDefaults;
  const nodes = stock && !extended ? declarations.slice(0, 3) : declarations;
  const columns = 1 + (kernel ? nodes.length + 1 : 0) + Number(stock) + tests.length;
  const headers = (
    <tr className={styles.headers}>
      <th scope="col">Model{configs && <span className={styles.coreHeading} title="CPU cores / GPU cores">CPU / GPU</span>}</th>
      {kernel && <>{nodes.map(([id, short, name]) => <th scope="col" key={id} data-sleep={id === "Sleep"} className={id === "Sleep" ? styles.controller : undefined} title={`${name} in device tree`}>{short}</th>)}
        {stock && <th scope="col" className={styles.stock} data-sleep="true">Deep sleep<span>Shipped firmware</span></th>}
        <th scope="col" className={styles.tested}>Tests</th></>}
      {tests.map(([id, short, name]) => (
        <th key={id} scope="col" data-sleep={night.some(([key]) => key === id)} title={name}>
          {short}{(id === "deep" || id === "s2idle") ? " log" : (kernel || id === "sleep.lid-suspend") && " test"}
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
                  <span>{state.gaps && !unavailable ? `${list.length} without reports` : unavailable ? "Channel unavailable" : `${list.filter(row => matched(row) && at(row, day)).length} of ${list.filter(matched).length} with reports`}</span>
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
                        {nodes.map(([key,,label]) => <td key={key} data-sleep={key === "Sleep"}>
                          {unavailable ? "–" : <Controller row={row} id={key} label={label} />}
                        </td>)}
                        {stock && <td data-sleep="true"><CellMark {...deepSleep(row)} /></td>}
                        <td className={styles.tested}>{point ? `${point.Reports} ${point.Reports === 1 ? "run" : "runs"}` : unavailable || extended ? "–" : "No test"}</td>
                      </>}
                      {!point && tests.length > 0 ? <td colSpan={tests.length} className={styles.gap}>{gap}</td> :
                        tests.map(([key,,name]) => {
                          const result = evidence(point, key);
                          return (
                            <td key={key} data-sleep={night.some(([id]) => id === key)}>
                              <Mark cell state={result?.State} name={name} detail={provenance(row, result).note} />
                            </td>
                          );
                        })}
                    </tr>
                    {open && <tr><td colSpan={columns}><Detail stock={stock} row={row} point={point} kernel={kernel} day={day} unavailable={unavailable} /></td></tr>}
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
