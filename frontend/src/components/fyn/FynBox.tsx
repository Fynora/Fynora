import { useRef, useState, type ChangeEvent } from 'react';
import { ArrowUp, Paperclip, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { FynTyped } from '../../api/endpoints';
import { typedLine } from '../../lib/fyn';
import { trackNavigation } from '../../lib/trackNavigation';
import { FynNotice } from './FynNotice';

// The server's own limits (FynScreenshotOcrService), checked here first so the answer is quick.
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_QUESTION = 2000;

/** What to do about not being able to type. */
const WAY_OUT: Partial<Record<FynTyped['state'], [string, string, string]>> = {
  AI_OFF: ['/app/settings?tab=data', 'Open Settings', 'settings'],
  LIMIT_REACHED: ['/app/billing', 'See Plus', 'billing'],
};

/** Where a question is typed. When none can be, one line in its place says why. */
export function FynBox({ typed, busy, onSend, onLeave }: {
  typed: FynTyped; busy: boolean; onSend: (text: string, image?: File) => void; onLeave: () => void;
}) {
  const [text, setText] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const line = typedLine(typed);

  if (typed.state === 'AGREE_FIRST') return <FynNotice onAgreed={() => setAgreed(true)} />;
  if (typed.state !== 'READY') {
    const way = WAY_OUT[typed.state];
    return (
      <div className="glass-panel fyn-line">
        <p>{line}</p>
        {way && <Link to={way[0]} className="look-text inline-flex min-h-[44px] flex-none items-center"
          onClick={() => { trackNavigation(way[2], 'contextual'); onLeave(); }}>{way[1]}</Link>}
      </div>
    );
  }

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0];
    e.target.value = ''; // so the same file can be picked again
    if (!picked) return;
    if (!IMAGE_TYPES.includes(picked.type)) return setError('Please attach a PNG, JPEG, or WebP screenshot.');
    if (picked.size > MAX_IMAGE_BYTES) return setError('This screenshot is too large. Choose one under 8 MB.');
    setError(null);
    setImage(picked);
  }
  const canSend = !busy && (text.trim().length > 0 || image !== null);
  function send() {
    if (!canSend) return;
    onSend(text, image ?? undefined);
    setText('');
    setImage(null);
    setError(null);
  }

  return (
    <div>
      {error && <p role="alert" className="px-2 pb-2 text-sm text-danger">{error}</p>}
      {image && (
        <div className="mb-2 flex items-center gap-2 px-2 text-sm text-ink">
          <Paperclip size={15} aria-hidden="true" className="flex-none text-muted" />
          <span className="min-w-0 truncate">{image.name}</span>
          <button type="button" aria-label="Remove attachment" className="fyn-icon" onClick={() => setImage(null)}><X size={16} aria-hidden="true" /></button>
        </div>
      )}
      <div className="fyn-box">
        <input ref={file} type="file" accept={IMAGE_TYPES.join(',')} onChange={pick} data-testid="fyn-screenshot-input" className="hidden" />
        <button type="button" title="Attach a screenshot" aria-label="Attach a screenshot" className="fyn-icon" onClick={() => file.current?.click()}>
          <Paperclip size={19} aria-hidden="true" />
        </button>
        <input
          autoFocus={agreed} aria-label="Ask about your money" placeholder={image ? 'Add a question (optional)' : 'Ask about your money'} maxLength={MAX_QUESTION}
          value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); }}
        />
        <button type="button" aria-label="Send" disabled={!canSend} onClick={send} className="fyn-send"><ArrowUp size={19} aria-hidden="true" /></button>
      </div>
      <p className="px-2 pt-2 text-center text-sm text-muted">{line}</p>
    </div>
  );
}
