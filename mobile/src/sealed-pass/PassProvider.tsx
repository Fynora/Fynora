import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { passApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { toUserMessage } from '../lib/apiError';
import { AppAlert } from '../lib/appAlert';
import { safeStorage } from '../lib/safeStorage';

export const PASS_CODE_KEY = 'fynora_pass_code';
export const CLAIM_RETRY_MS = 30_000;
const MAX_TRIES = 10;
/** Answers that are about this pass. Anything else (no connection, a restart, too many requests, a
 *  session being renewed) is about the moment, and is worth another try. */
const REFUSALS = [400, 404, 409, 422];

interface PassContextValue {
  /** Keep this pass until the person has an account with a verified phone, then put it in that account. */
  carry: (code: string) => void;
}

export const PassContext = createContext<PassContextValue>({ carry: () => {} });

export function usePass(): PassContextValue {
  return useContext(PassContext);
}

/**
 * Carries a pass a friend opened through sign-up and phone verification, then claims it once. The web's
 * PassProvider, kept in the phone's secure storage so closing the app on the way does not lose the pass.
 */
export function PassProvider({ children }: { children: ReactNode }) {
  const { token, phoneVerified, dismissReferralPrompt } = useAuth();
  const queryClient = useQueryClient();
  const [code, setCode] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const claiming = useRef<string | null>(null);
  /** Something newer than what storage held when the app started. */
  const touched = useRef(false);

  const keep = useCallback((next: string | null) => {
    touched.current = true;
    void (next ? safeStorage.setItem(PASS_CODE_KEY, next) : safeStorage.removeItem(PASS_CODE_KEY));
    setCode(next);
    setTries(0);
  }, []);

  useEffect(() => {
    void safeStorage.getItem(PASS_CODE_KEY).then((stored) => {
      if (stored && !touched.current) setCode(stored);
    });
  }, []);

  // Signing out drops it, so the next person on this phone does not get it. Someone who has not signed
  // in yet is not signing out.
  const wasSignedIn = useRef(token !== null);
  useEffect(() => {
    if (wasSignedIn.current && token === null) keep(null);
    wasSignedIn.current = token !== null;
  }, [token, keep]);

  // Coming back to the app is a good moment to try again: the pause below does not run in the background.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') setTries(0); });
    return () => subscription.remove();
  }, []);

  const ready = token !== null && phoneVerified && code !== null;
  useEffect(() => {
    if (!ready || code === null || tries > MAX_TRIES) return;
    function claim(pass: string) {
      if (claiming.current === pass) return;
      claiming.current = pass;
      // "Have a referral code?" asks for what they already brought.
      dismissReferralPrompt();
      passApi.claim(pass)
        .then(() => {
          keep(null);
          void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
          void queryClient.invalidateQueries({ queryKey: ['referrals-mine'] });
        })
        .catch((e: { response?: { status?: number } }) => {
          if (!REFUSALS.includes(e?.response?.status ?? 0)) { setTries((n) => n + 1); return; }
          keep(null);
          AppAlert.alert('Your pass was not added', toUserMessage(e, "This pass couldn't be added to your account."));
        })
        .finally(() => { claiming.current = null; });
    }
    if (tries === 0) { claim(code); return; }
    const timer = setTimeout(() => claim(code), CLAIM_RETRY_MS);
    return () => clearTimeout(timer);
    // dismissReferralPrompt is a new function on every render of AuthProvider; it only clears a flag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, code, tries, keep, queryClient]);

  const value = useMemo(() => ({ carry: keep }), [keep]);
  return <PassContext.Provider value={value}>{children}</PassContext.Provider>;
}
