import { phaseName, phaseOf } from "@/lib/fleet/activity";
import type { ReactNode } from "react";
import { Monitor, Radio } from "lucide-react";
import { type GlobeMac, type Host, modelOf, orbitOf } from "@/lib/fleet/globe";
import { healthOf } from "@/lib/fleet/playback";
import startup from "./omarchy-startup.svg";

export function LeaseLight({ idle = false }: { idle?: boolean }) {
  return <Radio size={15} className={idle ? "lease-idle" : "lease-light"} aria-hidden />;
}

const macbook = typeof startup === "string" ? startup : startup.src;

function Computer({ picture }: { picture: string }) {
  if (picture.startsWith("mini-") || picture === "studio")
    return (
      <g stroke="none">
        <rect x="-13" y="-6" width="26" height="14" rx="4" fill="#748b9e" />
        <rect x="-13" y="-8" width="26" height="11" rx="4" fill="#e9f2fa" />
        <path d="M-9 5h3m2 0h3" stroke="#16243c" strokeWidth="1.4" />
        <path d="M7 5h2" stroke="currentColor" strokeWidth="1.6" />
      </g>
    );
  if (!/^(air-|pro-\d|neo$)/.test(picture)) return <Monitor x={-11} y={-11} size={22} />;
  return <image href={macbook} x={-16} y={-12} width={32} height={24} />;
}

type Ring = {
  welcome?: string;
  selected?: string;
  macs: GlobeMac[];
  radius: number;
  outer?: boolean;
  compact: boolean;
  inspect: Inspect;
};

export type Inspect = (macs: GlobeMac[], anchor: Element) => void;

function osStatus(mac: GlobeMac) {
  if (mac.switching) return "Restarting into " + (mac.switching === "macos" ? "macOS" : "Omarchy");
  return mac.macosSeen ? "macOS" : "";
}

function Nodes({ macs, radius, outer = false, compact, inspect, selected, welcome }: Ring) {
  const limit = outer ? 10 : 8;
  const visible = macs.slice(0, limit);
  // Two outer nodes sit at opposite poles with room for full model names.
  const full = visible.length === 1 || (outer && visible.length === 2);
  const size = compact ? radius * (outer ? 14 / 75 : 12 / 47) : full ? 23 : 18;
  // Keep the top open for the lease badge on crowded rings. Eight labels
  // need a cardinal layout so the two nearest the top stay separate.
  const offset = !outer && visible.length >= 4 && visible.length < 8 ? 0.5 : 0;
  return visible.map((mac, i) => {
    const angle = ((i + offset) / visible.length) * 2 * Math.PI - Math.PI / 2;
    const x = radius * Math.cos(angle),
      y = radius * Math.sin(angle);
    const overflow = macs.length > limit && i === limit - 1;
    const group = overflow ? macs.slice(i) : [mac];
    const phase = group.map(phaseOf).find(Boolean);
    const label = modelOf(mac, !full);
    const os = osStatus(mac);
    const restarting = group.some((m) => m.switching);
    const tooltip = group.map((m) => {
      const source = outer ? "leased" : m.macHandle ? "Mac handle @" + m.macHandle
        : m.host ? "hosted" : m.lab ? "Lab-owned" : "Volunteer unknown";
      return [m.name, modelOf(m), source, osStatus(m)].filter(Boolean).join(" · ");
    }).join(", ");
    const width = Math.max(42, label.length * (full ? 6.6 : 5.65) + 10);
    return (
      <g key={mac.name} data-health={healthOf(mac)} className={outer ? "loan-node" : "home-node"}>
        <title>{tooltip}</title>
        {!outer && <line x1={x * 0.28} y1={y * 0.28} x2={x} y2={y} />}
        <g
          transform={`translate(${x},${y})`}
          className="mac-target"
          data-machine={mac.name}
          data-welcome={welcome === mac.name}
          data-phase={phase}
          data-selected={group.some((m) => m.name === selected)}
          role="button"
          tabIndex={0}
          aria-label={
            overflow
              ? `Inspect ${group.length} more Macs, ${tooltip}`
              : `Inspect ${mac.name}, ${modelOf(mac)}${os ? ", " + os : ""}${phase ? ", " + phaseName(phase) : ""}`
          }
          aria-haspopup="dialog"
          onClick={(event) => inspect(group, event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              inspect(group, event.currentTarget);
            }
          }}
        >
          <circle r={size} />
          {phase && (
            <g className="job-track" aria-hidden>
              <circle r={size + 4} opacity=".23" />
              <circle r={size + 4} pathLength="100" className="job-orbit" />
            </g>
          )}
          {overflow ? (
            <text y="4" textAnchor="middle" fontSize={12} fill="currentColor" stroke="none">
              +{macs.length - limit + 1}
            </text>
          ) : (
            <>
              <g transform={`scale(${size / 18})`}>
                <Computer picture={mac.picture} />
              </g>
              {!compact && (
                <g className="model-label" transform={`translate(0,${size + 5})`}>
                  <rect x={-width / 2} y="-9" width={width} height="18" rx="6" />
                  <text y="4" textAnchor="middle" fontSize={full ? 12 : 11}>
                    {label}
                  </text>
                </g>
              )}
            </>
          )}
          <g className="os-beacon" data-visible={restarting || group.some((m) => m.macosSeen)} data-restarting={restarting}
            transform={`translate(${size * 0.76},${-size * 0.76})`} aria-hidden>
            <g className="os-disc">
              <circle r={compact ? 5 : 8} />
              <g transform={compact ? "scale(.6)" : undefined}>
                <path className="os-pulse" d="M-5 0h2l1.6 -4 2.5 8L3 0h2" />
                <path className="os-spin" d="M4 -1a4 4 0 1 0 0 3M4 -5v4H0" />
              </g>
            </g>
          </g>
        </g>
      </g>
    );
  });
}

type NetworkProps = { welcome?: string; selected?: string; host: Host; compact?: boolean; children: ReactNode; inspect: Inspect };

export function Network({ host, compact = false, children, inspect, selected, welcome }: NetworkProps) {
  const { inner, outer } = orbitOf(host);
  // Keep the SVG coordinate system stable when a pin opens. Scaling the two
  // tracks independently lets their nodes follow them into the compact layout.
  const home = inner.length >= 4 ? 86 : inner.length ? 76 : 49;
  const loan = inner.length ? home + 56 : 91;
  const extent = (outer.length ? loan : home) + 40;
  const edge = compact ? (outer.length ? 93 : 62) : extent;
  const ring = outer.length ? (compact ? 75 : loan) : compact ? 47 : home;
  const scale = (radius: number, small: number) => (compact ? (small * extent) / (radius * edge) : 1);
  return (
    <span className="network" data-edge={edge} data-ring={ring}>
      <svg className="orbits" viewBox={`-${extent} -${extent} ${extent * 2} ${extent * 2}`}>
        <g transform={`scale(${scale(home, 47)})`}>
          <circle r={home} className="track" />
          <circle r={home - 8} className="ticks" strokeDasharray="1 4" />
          <circle r={home} pathLength="100" className="runner" strokeDasharray="7 43" />
          <Nodes welcome={welcome} selected={selected} inspect={inspect} macs={inner} radius={home} compact={compact} />
        </g>
        {!!outer.length && (
          <g transform={`scale(${scale(loan, 75)})`}>
            <circle r={loan} className="loan-track" strokeDasharray="3 5" />
            <Nodes welcome={welcome} selected={selected} inspect={inspect} macs={outer} radius={loan} compact={compact} outer />
          </g>
        )}
      </svg>
      {children}
    </span>
  );
}
