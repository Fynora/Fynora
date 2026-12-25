import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { passApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';

/** Session storage, not local: it lives as long as this tab, so a pass opened on a shared computer is
 *  not waiting for whoever signs up there tomorrow. Listed on the Cookie Policy. */
export const PASS_CODE_KEY = 'fynora_pass_code';
export const CLAIM_RETRY_MS = 30_000;
const MAX_TRIES = 10;
/** Answers that are about this pass. Anything else (no connection, a restart, too many requests, a
 *  session being renewed) is about the moment, and is worth another try. */
const REFUSALS = [400, 404, 409, 422];

interface PassContextValue {
  /** Keep this pass until the person has an account with a verified phone, then put it in that account. */
  carry: (code: string) => void;
  /** Why the pass they carried could not be added, in the server's words. */
  notice: string | null;
  dismissNotice: () => void;
}

export const PassContext = createContext<PassContextValue>({ carry: () => {}, notice: null, dismissNotice: () => {} });

export function usePass(): PassContextValue {
  return useContext(PassContext);
}

function stored(): string | null {
  try { return sessionStorage.getItem(PASS_CODE_KEY); } catch { return null; }
}
function store(code: string | null) {
  try {
    if (code) sessionStorage.setItem(PASS_CODE_KEY, code);
    else sessionStorage.removeItem(PASS_CODE_KEY);
  } catch { /* Blocked storage: the pass still lasts until a reload, and the link and code still work. */ }
}

/** Carries a pass a friend opened through sign-up and phone verification, then claims it once. */
export function PassProvider({ children }: { children: ReactNode }) {
  const { token, phoneVerified, dismissReferralPrompt } = useAuth();
  const queryClient = useQueryClient();
  const [code, setCode] = useState<string | null>(stored);
  const [tries, setTries] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const claiming = useRef<string | null>(null);

  const keep = useCallback((next: string | null) => {
    store(next);
    setCode(next);
    setTries(0);
  }, []);

  // Signing out drops it, so the next person on this computer does not get it. Someone who has not
  // signed in yet is not signing out.
  const [wasSignedIn, setWasSignedIn] = useState(token !== null);
  if (wasSignedIn !== (token !== null)) {
    setWasSignedIn(token !== null);
    if (token === null) { setCode(null); setNotice(null); setTries(0); }
  }
  useEffect(() => { if (code === null) store(null); }, [code]);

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
        .catch((e: any) => {
          if (!REFUSALS.includes(e?.response?.status)) { setTries((n) => n + 1); return; }
          keep(null);
          setNotice(e.response.data?.message ?? "This pass couldn't be added to your account.");
        })
        .finally(() => { claiming.current = null; });
    }
    if (tries === 0) { claim(code); return; }
    const timer = setTimeout(() => claim(code), CLAIM_RETRY_MS);
    return () => clearTimeout(timer);
    // dismissReferralPrompt is a new function on every render of AuthProvider; it only clears a flag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, code, tries, keep, queryClient]);

  const value = useMemo(() => ({ carry: keep, notice, dismissNotice: () => setNotice(null) }), [keep, notice]);
  return <PassContext.Provider value={value}>{children}</PassContext.Provider>;
}

export function PassNotice() {
  const { notice, dismissNotice } = usePass();
  if (!notice) return null;
  return (
    <div role="status" className="mb-4 flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3">
      <p className="text-sm text-ink">{notice}</p>
      <button type="button" onClick={dismissNotice}
        className="flex-none min-h-[2.75rem] px-2 text-sm font-semibold text-primary underline underline-offset-4">Close</button>
    </div>
  );
}
