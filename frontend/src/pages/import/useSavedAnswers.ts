import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { importApi, type ReviewAnswers } from '../../api/endpoints';
import type { CheckState } from './importState';
import { toSavedAnswers } from './savedAnswers';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed' | 'changed-elsewhere';

const WAIT_MS = 1000;
const AGAIN_AFTER_MS = [5_000, 15_000, 60_000];
const CHANGED_ELSEWHERE = 'IMPORT_028';

interface Failure { response?: { status?: number; data?: { errorCode?: string } } }

/**
 * Sends one import's answers, one save at a time, a second after the last change. Each save carries the
 * revision the last one returned, so a save from an older tab is refused and not written over newer answers.
 */
function createSaver(sessionId: string, start: string, firstRevision: number, tell: (s: SaveStatus) => void, changedElsewhere: () => void) {
  let revision = firstRevision;
  let stored = start;
  let latest = start;
  let sending = false;
  // A save whose reply never came may have been stored. The server accepts the same one again, so it goes first.
  let unanswered: string | null = null;
  let failures = 0;
  let paused = false;
  let left = false;
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const say = (s: SaveStatus) => { if (!paused && !left) tell(s); };
  const after = (ms: number) => { clearTimeout(timer); timer = setTimeout(send, ms); };

  /** `closing`: the page may be about to go. */
  function send(closing = false) {
    clearTimeout(timer);
    if (sending || paused || over || (unanswered === null && latest === stored)) return;
    const body = unanswered ?? latest;
    sending = true;
    say('saving');
    const answers = { ...(JSON.parse(body) as ReviewAnswers), revision };
    (closing ? importApi.saveAnswers(sessionId, answers, true) : importApi.saveAnswers(sessionId, answers)).then((reply) => {
      sending = false;
      revision = reply.revision;
      stored = body;
      unanswered = null;
      failures = 0;
      say('saved');
      send();
    }, (e: Failure) => {
      sending = false;
      const status = e?.response?.status;
      if (status === 404 || status === 405) {
        over = true;
        say('idle');
      } else if (e?.response?.data?.errorCode === CHANGED_ELSEWHERE) {
        over = true;
        say('changed-elsewhere');
        if (!paused && !left) changedElsewhere();
      } else {
        unanswered = status === undefined || status >= 500 ? body : null;
        failures++;
        say('failed');
        if (!left) after(AGAIN_AFTER_MS[Math.min(failures, AGAIN_AFTER_MS.length) - 1]);
      }
    });
  }

  return {
    changed(next: string) {
      if (next === latest) return;
      latest = next;
      if (!sending) after(failures > 0 ? 0 : WAIT_MS);
    },
    now: () => send(true),
    stop() { paused = true; clearTimeout(timer); },
    resume() { paused = false; after(WAIT_MS); },
    leave() { left = true; send(); },
  };
}

/** Keeps the answers of an import that is not finished, so that leaving the page loses none. */
export function useSavedAnswers({ sessionId, state, revision, onChangedElsewhere }: {
  /** Null for a statement with nothing to save to, such as one imported again. */
  sessionId: string | null;
  state: CheckState | null;
  /** The revision `state` was opened with. Give a new one together with a reloaded `state`. */
  revision: number;
  onChangedElsewhere: () => void;
}): { status: SaveStatus; stop: () => void; resume: () => void } {
  const [status, setStatus] = useState<SaveStatus>('idle');
  const answers = useMemo(() => (state ? JSON.stringify(toSavedAnswers(state, 0)) : null), [state]);
  const ready = sessionId !== null && answers !== null;
  const now = useRef({ answers, onChangedElsewhere });
  now.current = { answers, onChangedElsewhere };
  const saver = useRef<ReturnType<typeof createSaver> | null>(null);

  useEffect(() => {
    if (!ready) return;
    setStatus('idle');
    const mine = createSaver(sessionId, now.current.answers!, revision, setStatus, () => now.current.onChangedElsewhere());
    saver.current = mine;
    const onHidden = () => { if (document.visibilityState === 'hidden') mine.now(); };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      saver.current = null;
      mine.leave();
    };
  }, [ready, sessionId, revision]);

  useEffect(() => { if (answers !== null) saver.current?.changed(answers); }, [answers]);

  const stop = useCallback(() => saver.current?.stop(), []);
  const resume = useCallback(() => saver.current?.resume(), []);
  return { status, stop, resume };
}
