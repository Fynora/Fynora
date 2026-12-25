import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { FYN_OFF, FynContext } from '../components/fyn/useFyn';

export const fynAsk = vi.fn();
export const fynAskInWords = vi.fn();

/** Fyn switched on, as the pages that offer a question see it. */
export function FynOn({ children }: { children: ReactNode }) {
  return <FynContext.Provider value={{ ...FYN_OFF, on: true, ask: fynAsk, askInWords: fynAskInWords }}>{children}</FynContext.Provider>;
}
