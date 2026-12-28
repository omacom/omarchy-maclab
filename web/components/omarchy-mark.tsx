// Omarchy's own mark, in its own green, fitted to 24 px: the original's outline,
// with each 1.6 px line and gap at 1.5 so every line starts on a whole pixel.
// The headers' bottom rule centres their row on half a pixel, so the mark sits
// half a pixel lower.
export function OmarchyMark({ className = "relative top-[0.5px] size-6 shrink-0" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        className="fill-omarchy"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M24 24H14.5V22.5H22.5V1.5H13V4.5H4.5V19.5H19.5V4.5H18V3H21V21H13V24H0V0H24ZM1.5 22.5H11.5V21H3V12.5H1.5ZM1.5 11H3V3H11.5V1.5H1.5Z"
      />
    </svg>
  );
}
