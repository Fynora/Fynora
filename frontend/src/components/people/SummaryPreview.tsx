import { Button, useDialogA11y } from '../../design-system';

/** The exact summary, shown before it leaves: it may carry the user's own notes. */
export function SummaryPreview({ to, text, hasNotes, onClose, onShare }: {
  to: string; text: string; hasNotes: boolean; onClose: () => void; onShare: () => Promise<void>;
}) {
  const panelRef = useDialogA11y({ onClose });
  const canShare = typeof navigator.share === 'function';
  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="summary-preview-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md p-5 pointer-events-auto space-y-3"
        >
          <h3 id="summary-preview-title" className="font-semibold text-ink text-sm">{`Share with ${to}`}</h3>
          <p className="text-sm text-ink whitespace-pre-wrap break-words bg-surface border border-border rounded-lg p-3">{text}</p>
          {hasNotes && <p className="text-xs text-muted">Your notes on these payments are in it. Check it before you send it.</p>}
          <div className="flex gap-2">
            <Button type="button" onClick={() => void onShare()}>{canShare ? 'Share' : 'Copy'}</Button>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </div>
    </>
  );
}
