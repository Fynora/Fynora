import { createContext, useContext } from 'react';
import type { FynQuestion } from '../../api/endpoints';
import type { FynChat } from './useFynChat';

export const FYN_PAGE = '/app/fyn';

export interface FynState {
  /** Tapped answers are switched on and in this person's plan. While false, everything stays as it was. */
  on: boolean;
  /** Whether `on` is known yet. */
  known: boolean;
  /** The panel is showing. */
  shown: boolean;
  chat: FynChat | null;
  open: () => void;
  /** Opens Fyn with a question that has a ready answer. */
  ask: (question: FynQuestion) => void;
  /** Opens Fyn with words the person typed somewhere else. */
  askInWords: (text: string) => void;
  close: () => void;
  /** From the panel to the full page, in the same chat. */
  expand: () => void;
}

const none = () => {};
export const FYN_OFF: FynState = { on: false, known: true, shown: false, chat: null, open: none, ask: none, askInWords: none, close: none, expand: none };
export const FynContext = createContext<FynState>(FYN_OFF);

/** Fyn, from anywhere in the app. Off outside a FynProvider. */
export const useFyn = () => useContext(FynContext);
