"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";

type Action = { label: string; run: () => void };
const Register = createContext<((action: Action) => () => void) | null>(null);
const Actions = createContext<Action[]>([]);

// A section calls useCommand with an action labd offers, or undefined.
// Run the same flow as its visible button, including any confirmation and
// labd's check at submission. Leaving the section removes its actions.
// Page destinations live in lib/shell/navigation.ts, record lookups in lib/shell/records.ts.
export function useCommand(action?: Action) {
  const register = useContext(Register);
  const label = action?.label;
  const run = action?.run;
  useEffect(() => {
    if (register && label && run) return register({ label, run });
  }, [register, label, run]);
}

export const useActions = () => useContext(Actions);

export function CommandRegistry({ children }: { children: ReactNode }) {
  const [actions, set] = useState<Action[]>([]);
  const register = useCallback((action: Action) => {
    set((previous) => [...previous, action]);
    return () => set((previous) => previous.filter((item) => item !== action));
  }, []);
  return (
    <Register value={register}>
      <Actions value={actions}>{children}</Actions>
    </Register>
  );
}
