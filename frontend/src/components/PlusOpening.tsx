import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDialogA11y } from '../design-system';
import { firstNameOf } from '../lib/firstName';
import { trackNavigation } from '../lib/trackNavigation';
import { formatDate } from '../utils/date';

/** Focus goes to the word once it shows, not to a button, which would open with a ring round it. */
function focusWord(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}

/**
 * The full-screen moment after paying for Plus: a dark screen and one line of light while the payment is
 * confirmed, then the dark parts along that line and shows "Plus".
 *
 * `confirmed` must come from the server's own answer, never from the payment window closing. Escape
 * closes it at any time; while it waits, that leaves the Billing page's own "Activating" line in charge.
 * The same moment in the phone app: mobile/src/components/PlusOpening.tsx.
 */
export function PlusOpening({ confirmed, fullName, renewsOn, onClose }: {
  confirmed: boolean; fullName: string | null; renewsOn: string | null; onClose: () => void;
}) {
  const navigate = useNavigate();
  const panelRef = useDialogA11y({ onClose });
  const firstName = firstNameOf(fullName);

  // The page behind must not scroll under a full-screen moment.
  useEffect(() => {
    const page = document.documentElement;
    const before = page.style.overflow;
    page.style.overflow = 'hidden';
    return () => { page.style.overflow = before; };
  }, []);

  return (
    <div ref={panelRef} role="dialog" aria-modal="true" aria-label={confirmed ? 'Plus is on' : 'Confirming your payment'}
      tabIndex={-1} data-testid="plus-opening" data-confirmed={confirmed || undefined} className="plus-opening"
      // useDialogA11y wraps from the first button; the word comes before it.
      onKeyDown={(e) => { if (e.key === 'Tab' && e.shiftKey && document.activeElement?.tagName !== 'BUTTON') e.preventDefault(); }}>
      {confirmed && (
        <div className="plus-opening-page">
          <p className="plus-opening-yours">{firstName ? `It’s yours, ${firstName}.` : 'It’s yours.'}</p>
          <h2 ref={focusWord} tabIndex={-1} className="plus-opening-word">Plus</h2>
          <div className="plus-opening-end">
            {renewsOn && <p>Renews on {formatDate(renewsOn)}.</p>}
            <div className="plus-opening-actions">
              <button type="button" onClick={() => { trackNavigation('home', 'contextual'); onClose(); void navigate('/app'); }}>Go to dashboard</button>
              <button type="button" onClick={onClose}>See your plan</button>
            </div>
          </div>
        </div>
      )}
      <div className="plus-opening-half" />
      <div className="plus-opening-half" />
      <div className="plus-opening-line" />
      <p role="status" className="plus-opening-wait">{confirmed ? 'Plus is on' : 'Confirming your payment'}</p>
    </div>
  );
}
