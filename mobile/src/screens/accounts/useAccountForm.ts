import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { mayHaveGoneThrough } from '../../lib/accountForm';
import { AppAlert } from '../../lib/appAlert';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';

interface State {
  key: string;
  busy: boolean;
  /** Why nothing was saved. */
  problem: string | null;
  /** What was typed, or null while nothing was. */
  draft: object | null;
}
const fresh = (key: string): State => ({ key, busy: false, problem: null, draft: null });

/**
 * What the sheet's forms, and deleting, share: one request at a time, and no way out that loses what was typed
 * without asking. It is held by the sheet and not by the form in it, because a sheet is emptied
 * while the app is locked, and people do leave to read a figure in their bank app.
 *
 * `key` names one opening of one form, and `open` is whether the sheet is. A new form starts afresh, and a
 * late answer to an old one changes nothing in it. `onUnsure` is called once the person is out of a form
 * whose request got no answer.
 */
export function useAccountForm(key: string, open: boolean, onUnsure: () => void) {
  const [state, setState] = useState(() => fresh(key));
  if (state.key !== key) setState(fresh(key));
  const put = (change: (now: State) => Partial<State>) => setState((now) => (now.key === key ? { ...now, ...change(now) } : now));

  // State is one render late, so a fast second press is stopped here.
  const working = useRef<string | null>(null);
  const dirty = useRef(false);
  const asking = useRef(false);
  useEffect(() => { dirty.current = false; asking.current = false; }, [key]);
  /** The form the person is in now, or null. A notification can take them out of one that is still saving. */
  const current = useRef<string | null>(null);
  /** A try got no answer, so what it was to change may have changed. */
  const unsure = useRef(false);
  useEffect(() => {
    current.current = open ? key : null;
    return () => {
      current.current = null;
      if (unsure.current) { unsure.current = false; onUnsure(); }
    };
  }, [key, open, onUnsure]);
  const setDirty = useCallback((is: boolean) => { dirty.current = is; }, []);

  /** Whether the person is still in the form this was made for. */
  const isHere = () => current.current === key;

  /** One question at a time, and none while something is on its way. */
  function ask(title: string, message: string | undefined, stay: string, act: string, then: () => void) {
    if (working.current === key || asking.current) return;
    asking.current = true;
    Keyboard.dismiss();
    AppAlert.alert(title, message, [
      { text: stay, style: 'cancel', onPress: () => { asking.current = false; } },
      { text: act, style: 'destructive', onPress: then },
    ]);
  }

  /** Out of the form, by any way there is. */
  function leave(then: () => void) {
    if (working.current === key || asking.current) return;
    if (dirty.current) ask('Leave without saving?', undefined, 'Keep editing', 'Leave', then);
    else then();
  }

  /** `failed` turns a refusal into the words to show, or null when it was saved after all. */
  async function run(context: string, send: () => Promise<void>, failed: (e: unknown) => Promise<string | null>): Promise<void> {
    if (working.current === key) return;
    working.current = key;
    asking.current = false;
    Keyboard.dismiss();
    put(() => ({ busy: true, problem: null }));
    const startedAt = requestStartedAt();
    let problem: string | null = null;
    try {
      await send();
    } catch (e) {
      reportTransportFailure(e, context, startedAt);
      if (mayHaveGoneThrough(e)) { if (isHere()) unsure.current = true; else onUnsure(); }
      problem = await failed(e);
    } finally {
      if (working.current === key) working.current = null;
    }
    // What was saved is read again by whoever was told of it.
    if (!problem && isHere()) unsure.current = false;
    if (problem) hapticError(); else hapticSuccess();
    put(() => ({ busy: false, problem }));
  }

  return {
    busy: state.busy,
    problem: state.problem,
    draft: state.draft,
    /** Something was typed, so an old problem is no longer about what is there. */
    change: (next: (draft: object | null) => object) => put((now) => ({ draft: next(now.draft), problem: null })),
    setDirty,
    isHere,
    ask,
    leave,
    run,
  };
}
export type AccountForm = ReturnType<typeof useAccountForm>;

/** A form's fields: as the account has them until something is typed, then as they were from that moment on. */
export function useDraft<T extends object>(form: AccountForm, start: () => T): [T, (change: Partial<T>) => void] {
  return [(form.draft as T | null) ?? start(), (change) => form.change((draft) => ({ ...(draft ?? start()), ...change }))];
}
