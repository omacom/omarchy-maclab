import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./models.module.css";

// Render outside the horizontally scrolling table and sticky headings.
export function CellMark({ state, glyph, label }: { state: string; glyph: string; label: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<DOMRect>();
  const show = () => setAnchor(button.current?.getBoundingClientRect());
  const hide = () => setAnchor(undefined);
  useEffect(() => {
    if (!anchor) return;
    const outside = (event: Event) => {
      if (!button.current?.contains(event.target as Node)) hide();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [anchor]);

  const above = anchor && anchor.top > window.innerHeight / 2;
  return <>
    <button ref={button} type="button" className={styles.mark} data-state={state} aria-label={label}
      onFocus={show} onBlur={hide} onMouseEnter={show} onMouseLeave={hide}
      onClick={event => { event.stopPropagation(); show(); }}>
      <span aria-hidden="true">{glyph}</span>
    </button>
    {anchor && createPortal(
      <div role="tooltip" className={styles.tip} style={{
        left: Math.max(10, Math.min(anchor.left + anchor.width / 2 - 160, window.innerWidth - 330)),
        ...(above ? { bottom: window.innerHeight - anchor.top + 5 } : { top: anchor.bottom + 5 }),
      }}>{label}</div>, document.body)}
  </>;
}
