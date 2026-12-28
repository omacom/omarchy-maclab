"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

// Discard the one-time answer before the browser freezes a page for Back.
export function useOnce<T>() {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    const clear = () => flushSync(() => setValue(undefined));
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);
  return [value, setValue] as const;
}
