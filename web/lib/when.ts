// Times as the lab's pages say them: in the lab's own time zone, Brisbane's,
// as labd's pages do ("2026-12-20 14:05 AEST").

const parts = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Brisbane",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZoneName: "short",
});

function partsOf(iso: string) {
  const out: Record<string, string> = {};
  for (const p of parts.formatToParts(new Date(iso))) out[p.type] = p.value;
  return out;
}

// whenDay is a moment to the minute, with its zone.
export function whenDay(iso: string): string {
  const p = partsOf(iso);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ${p.timeZoneName}`;
}

// clock is a moment's time of day to the second, for a log line.
export function clock(iso: string): string {
  const p = partsOf(iso);
  return `${p.hour}:${p.minute}:${p.second}`;
}

// took is a length of time in a few words: 42 s, 3 min 10 s, 2 h 5 min.
export function took(ms: number): string {
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec} s`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min ${sec % 60} s`;
  return `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min`;
}
