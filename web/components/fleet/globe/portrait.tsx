import { Laptop } from "lucide-react";
import { useState } from "react";
import type { Host } from "@/lib/fleet/globe";

// Small enough to read at pin size. Only use the label already visible on
// Fleet. An unshared photo must never cause a GitHub lookup.
const suits = [
  ["#143469", "#77e5ff", "#387bce"],
  ["#482457", "#ffb6cf", "#dc5596"],
  ["#17404d", "#93fbd1", "#10ad9c"],
  ["#4d2957", "#ffd079", "#ef7851"],
  ["#292863", "#cfb5ff", "#9265ee"],
  ["#103d50", "#d3f66b", "#70bb61"],
  ["#3d2b5c", "#ff9790", "#de5666"],
  ["#1d3667", "#ffe484", "#e0992a"],
];

function Pilot({ name }: { name: string }) {
  let seed = 0;
  for (const char of name.toLowerCase()) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0;
  const [sky, light, shade] = suits[seed % suits.length];
  const flip = seed & 8;
  const ears = seed & 16;
  const eyes = (seed >>> 5) % 3;
  const radius = seed & 128 ? 13 : 20;
  return (
    <svg className="fleet-pilot" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" fill={sky} />
      <g transform={flip ? "translate(64 0) scale(-1 1)" : undefined}>
        <path d="M0 43Q19 29 64 19V64H0Z" fill={shade} opacity=".55" />
        <path d="M12 8l1.5 4.5L18 14l-4.5 1.5L12 20l-1.5-4.5L6 14l4.5-1.5Z" fill="white" />
        <circle cx="47" cy="8" r="1.5" fill={light} />
        <path d="M10 64Q14 46 32 46T54 64" fill={light} />
        <path d="M23 64V52h18v12" fill={shade} />
        {ears ? (
          <path d="M13 28L16 9l15 10 15-9 4 18" fill={light} />
        ) : (
          <>
            <path d="M32 17V8" stroke={light} strokeWidth="3" />
            <circle cx="32" cy="7" r="4" fill={light} />
          </>
        )}
        <rect x="6" y="29" width="52" height="14" rx="5" fill={shade} />
        <rect x="10" y="14" width="44" height="40" rx={radius} fill={light} />
        <rect x="14" y="22" width="36" height="26" rx={radius / 1.6} fill={shade} />
        <rect x="16" y="24" width="33" height="22" rx={radius / 1.8} fill="#0a1530" />
        <path d="M21 29Q24 26 30 27" stroke="white" opacity=".32" strokeWidth="2" strokeLinecap="round" fill="none" />
        <path
          d={eyes === 0 ? "M27 33v5m13-5v5" : eyes === 1 ? "M24 36l3-3 3 3m7 0 3-3 3 3" : "M25 35h5m10-2v5"}
          fill="none" stroke={light} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"
        />
        <path d="M30 58h4" stroke="white" strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function Face({ name, avatar }: { name: string; avatar?: string }) {
  const [failed, setFailed] = useState<string>();
  if (avatar && avatar !== failed) {
    // The web embeds a shared portrait or public Mac handle thumbnail.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={avatar} alt="" draggable={false} onError={() => setFailed(avatar)} />;
  }
  return <Pilot name={name} />;
}

export function Portrait({ host }: { host: Host }) {
  return <DetailPortrait host={host} photo={host.avatar} />;
}

// Grouped pins can combine several enrollments. A single Mac's detail
// only shows a photo shared for this Mac or the borrower's personal pin.
export function DetailPortrait({ host, photo }: { host: Host; photo?: string }) {
  return (
    <span className="portrait" aria-hidden>
      {host.name.startsWith("@") ? <Face name={host.name.slice(1)} avatar={photo} /> : <Laptop size="58%" />}
    </span>
  );
}
