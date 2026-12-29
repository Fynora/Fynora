import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import type { ViewInstance } from 'react-native';

// Two contexts, not one, and this is load-bearing, not stylistic: a single context whose value
// object bundles `register` alongside `targets` gives `register` a new identity every time ANY
// target registers (the value object itself is new on every re-render triggered by a
// registration). useRegisterTourTarget's useCallback then depends on that unstable identity, so
// the ref callback it hands back to <View ref={register}> changes on every render too -- and
// React re-invokes a changed ref callback (null, then the new node) on every commit, which
// re-registers, which re-renders, forever. Splitting `register` into its own context (created
// once, stable for the provider's whole lifetime) keeps ref-callback identity stable across
// registrations; only `useTourTarget`'s read side needs to react to `targets` changing.
const RegisterContext = createContext<((key: string, node: ViewInstance | null) => void) | null>(null);
const TargetsContext = createContext<Record<string, ViewInstance | null> | null>(null);

/** Tells the tour that a target changed place. Plain listeners, not state: with no tour open a move renders nothing. */
interface Moves { report: () => void; listen: (run: () => void) => () => void }
const MovesContext = createContext<Moves | null>(null);

function createMoves(): Moves {
  const listeners = new Set<() => void>();
  return {
    report: () => listeners.forEach((run) => run()),
    listen: (run) => {
      listeners.add(run);
      return () => { listeners.delete(run); };
    },
  };
}

export function TourTargetProvider({ children }: { children: ReactNode }) {
  const [targets, setTargets] = useState<Record<string, ViewInstance | null>>({});
  const [moves] = useState(createMoves);
  const register = useCallback((key: string, node: ViewInstance | null) => {
    setTargets((prev) => (prev[key] === node ? prev : { ...prev, [key]: node }));
  }, []);

  return (
    <RegisterContext.Provider value={register}>
      <TargetsContext.Provider value={targets}>
        <MovesContext.Provider value={moves}>{children}</MovesContext.Provider>
      </TargetsContext.Provider>
    </RegisterContext.Provider>
  );
}

export function useRegisterTourTarget(key: string) {
  const register = useContext(RegisterContext);
  if (!register) throw new Error('useRegisterTourTarget must be used within TourTargetProvider');
  return useCallback((node: ViewInstance | null) => register(key, node), [register, key]);
}

/**
 * The registering function itself, or null outside a provider. For a component that registers
 * several targets from one render (FloatingTabBar, one per tab) and so cannot call
 * useRegisterTourTarget once per target. Stable for the provider's lifetime.
 */
export function useTourRegister(): ((key: string, node: ViewInstance | null) => void) | null {
  return useContext(RegisterContext);
}

/** For a target that changes size or place while on screen: call it each time. Undefined outside a provider. */
export function useReportTourTargetMoved(): (() => void) | undefined {
  return useContext(MovesContext)?.report;
}

/** Listens for those reports; the returned function stops it. Stable for the provider's lifetime. */
export function useOnTourTargetMoved(): (run: () => void) => () => void {
  const moves = useContext(MovesContext);
  if (!moves) throw new Error('useOnTourTargetMoved must be used within TourTargetProvider');
  return moves.listen;
}

export function useTourTarget(key: string): ViewInstance | null {
  const targets = useContext(TargetsContext);
  if (!targets) throw new Error('useTourTarget must be used within TourTargetProvider');
  return targets[key] ?? null;
}
