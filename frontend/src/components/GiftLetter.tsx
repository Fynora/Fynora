import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { billingApi, type MySubscription, type PlusGiftLetter } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useDialogA11y } from '../design-system';
import { giftAddressee, giftHeadline } from '../lib/giftLetter';
import { trackNavigation } from '../lib/trackNavigation';
import { formatDate } from '../utils/date';

/** Gifts whose letter has opened since this page loaded. The server's own record is what counts from
 *  then on; this covers the moments before it is saved, and a save that failed. Outside the component
 *  because the app shell is mounted again on every page. */
const opened = new Set<string>();

export function resetGiftLetterForTests() {
  opened.clear();
}

/**
 * The letter a customer finds the first time they open the dashboard after an admin gave them Plus.
 * Once on the web and once in the phone app for each gift (mobile/src/components/GiftLetter.tsx),
 * remembered by the server on the gift itself, so another browser does not play it again.
 *
 * Never over the first-run setup, the referral-code question or any dialog already open: it waits for
 * the next time the dashboard is opened. The Plus offer pop-up never competes with it, since that one
 * is not shown while a free Plus runs.
 */
export function GiftLetter() {
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const { onboardingCompleted, referralPromptPending, fullName } = useAuth();
  const { data: subscription } = useQuery({
    queryKey: ['my-subscription'],
    queryFn: () => billingApi.mySubscription(),
  });
  const [open, setOpen] = useState<PlusGiftLetter | null>(null);
  const gift = subscription?.giftLetter ?? null;
  const onDashboard = /^\/app\/?$/i.test(pathname);

  useEffect(() => {
    if (!gift || gift.seenOnWeb || !onDashboard || !onboardingCompleted || referralPromptPending) return;
    if (new Date(gift.endsAt).getTime() <= Date.now()) return;
    if (!opened.has(gift.giftId)) {
      if (document.querySelector('[aria-modal="true"]')) return;
      opened.add(gift.giftId);
      setOpen(gift);
    }
    // Also reached when an earlier save failed and the server still says "not seen": saved again, quietly.
    billingApi.giftSeen(gift.giftId).then(
      () => queryClient.setQueryData<MySubscription>(['my-subscription'], (old) =>
        old?.giftLetter?.giftId === gift.giftId ? { ...old, giftLetter: { ...old.giftLetter, seenOnWeb: true } } : old),
      () => undefined,
    );
  }, [gift, onDashboard, onboardingCompleted, referralPromptPending, queryClient]);

  const close = useCallback(() => setOpen(null), []);
  return open ? <Letter gift={open} addressee={giftAddressee(fullName)} onClose={close} /> : null;
}

/** Focus starts on the letter's words, not on a button: a button would open with a ring round it, and on
 *  a short window would scroll the letter itself out of view. */
function focusWords(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}

function Letter({ gift, addressee, onClose }: { gift: PlusGiftLetter; addressee: string | null; onClose: () => void }) {
  const navigate = useNavigate();
  const panelRef = useDialogA11y({ onClose });

  // The page behind must not scroll under a full-screen letter.
  useEffect(() => {
    const page = document.documentElement;
    const before = page.style.overflow;
    page.style.overflow = 'hidden';
    return () => { page.style.overflow = before; };
  }, []);

  return (
    <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="gift-letter-title" aria-describedby="gift-letter-text"
      tabIndex={-1} data-testid="gift-letter" className="gift-letter"
      // useDialogA11y wraps from the first button; the words come before it.
      onKeyDown={(e) => { if (e.key === 'Tab' && e.shiftKey && document.activeElement?.tagName !== 'BUTTON') e.preventDefault(); }}>
      <div className="gift-stage">
        <div className="gift-sleeve">
          <div className="gift-back" />
          <div className="gift-well">
            <div className="gift-sheet">
              {addressee && <p className="gift-for">{addressee}</p>}
              <h2 id="gift-letter-title" ref={focusWords} tabIndex={-1} className="gift-title">{giftHeadline(gift.months)}</h2>
            </div>
          </div>
          <div className="gift-front">
            {/* BrandMark's F, pressed into the sleeve. */}
            <svg viewBox="30 24 38 52" aria-hidden="true">
              <rect x="32" y="26" width="13" height="48" rx="4" />
              <rect x="32" y="26" width="34" height="13" rx="4" />
              <rect x="32" y="50" width="25" height="12" rx="4" />
            </svg>
          </div>
        </div>
        <div className="gift-words">
          <p id="gift-letter-text">It’s already on, with nothing to pay.<br />It ends by itself on {formatDate(gift.endsAt)}.</p>
          <div className="gift-actions">
            <button type="button" onClick={onClose}>Open Fynora</button>
            <button type="button" onClick={() => {
              onClose();
              trackNavigation('subscription', 'contextual');
              void navigate('/app/billing');
            }}>
              See what’s included
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
