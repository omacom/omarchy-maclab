import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import styles from "./models.module.css";

// Share one active detail across both tables without re-rendering every cell on hover.
type Dismiss = () => void;
const ActiveMark = createContext<RefObject<Dismiss | null> | null>(null);

export function CellMarkGroup({ children }: { children: ReactNode }) {
  const activeRef = useRef<Dismiss | null>(null);
  return <ActiveMark value={activeRef}>{children}</ActiveMark>;
}

// Render outside the horizontally scrolling table and sticky headings.
export function CellMark({ state, glyph, label }: { state: string; glyph: string; label: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DOMRect>();
  const activeRef = useContext(ActiveMark);
  const hide = useCallback(() => setAnchor(undefined), []);
  const show = () => {
    if (activeRef && activeRef.current !== hide) {
      activeRef.current?.();
      activeRef.current = hide;
    }
    setAnchor(button.current?.getBoundingClientRect());
  };
  const open = !!anchor;
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!button.current?.contains(target) && !tip.current?.contains(target)) hide();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    // Tabbing can scroll the table after focus has already opened the detail.
    const reposition = () => {
      const cell = button.current;
      if (!cell || document.activeElement !== cell) return hide();
      const rect = cell.getBoundingClientRect();
      const viewport = cell.closest("table")?.parentElement?.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight ||
          (viewport && (rect.right < viewport.left || rect.left > viewport.right))) return hide();
      setAnchor(rect);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      if (activeRef?.current === hide) activeRef.current = null;
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [activeRef, hide, open]);

  const above = anchor && anchor.top > window.innerHeight / 2;
  return <span className={styles.trigger}
    onMouseEnter={show}
    onMouseLeave={() => { if (document.activeElement !== button.current) hide(); }}>
    <button ref={button} type="button" className={styles.mark} data-state={state} aria-label={label}
      onFocus={show} onBlur={hide}
      onClick={event => { event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); show(); }}>
      <span aria-hidden="true">{glyph}</span>
    </button>
    {anchor && createPortal(
      <div ref={tip} role="tooltip" className={styles.tip} data-above={above}
        onMouseDown={event => event.preventDefault()} onClick={event => event.stopPropagation()} style={{
          left: Math.max(10, Math.min(anchor.left + anchor.width / 2 - 160, window.innerWidth - 330)),
          ...(above ? { bottom: window.innerHeight - anchor.top + 5 } : { top: anchor.bottom + 5 }),
        }}>{label}</div>, document.body)}
  </span>;
}
