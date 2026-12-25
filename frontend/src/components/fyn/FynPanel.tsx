import { useEffect, useRef, useState } from 'react';
import { Maximize2, SquarePen, X } from 'lucide-react';
import { useDialogA11y } from '../../design-system';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { FynView } from './FynView';
import { useFyn } from './useFyn';
import type { FynChat } from './useFynChat';

/** Pages choose their layout by the window's width, the widest from 1280, so the panel's 400 come on top of that. */
const BESIDE = '(min-width: 1680px)';

function Inside({ chat, headingRef, onLeave }: { chat: FynChat; headingRef?: React.Ref<HTMLHeadingElement>; onLeave: () => void }) {
  const { close, expand } = useFyn();
  return (
    <>
      <div className="fyn-head">
        <h2 id="fyn-title" ref={headingRef} tabIndex={-1} className="flex-1 font-display text-lg font-bold text-ink outline-none">Ask Fyn</h2>
        <button type="button" aria-label="New chat" title="New chat" className="fyn-icon" onClick={chat.fresh}><SquarePen size={18} aria-hidden="true" /></button>
        <button type="button" aria-label="Open as a full page" title="Open as a full page" className="fyn-icon" onClick={expand}><Maximize2 size={17} aria-hidden="true" /></button>
        <button type="button" aria-label="Close" title="Close" className="fyn-icon" onClick={close}><X size={19} aria-hidden="true" /></button>
      </div>
      <FynView chat={chat} onLeave={onLeave} />
    </>
  );
}

/** Beside the page, which stays usable: following a link in it leaves the panel open. */
function Beside({ chat }: { chat: FynChat }) {
  const { close } = useFyn();
  const heading = useRef<HTMLHeadingElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    heading.current?.focus();
    return () => { if (document.activeElement === document.body) opener?.focus?.(); };
  }, [opener]);
  return (
    <aside aria-labelledby="fyn-title" className="glass-page dash-page fyn-panel is-beside"
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[aria-modal="true"]')) close(); }}>
      <Inside chat={chat} headingRef={heading} onLeave={() => {}} />
    </aside>
  );
}

function Over({ chat }: { chat: FynChat }) {
  const { close } = useFyn();
  const panel = useDialogA11y({ onClose: close });
  return (
    <>
      <div className="fixed inset-0 z-30 bg-black/40" onClick={close} />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="fyn-title" tabIndex={-1} className="glass-page dash-page fyn-panel is-over">
        <Inside chat={chat} onLeave={close} />
      </div>
    </>
  );
}

/** Fyn over or beside whatever page is open. */
export function FynPanel() {
  const { shown, chat } = useFyn();
  const beside = useMediaQuery(BESIDE);
  if (!shown || !chat) return null;
  return beside ? <Beside chat={chat} /> : <Over chat={chat} />;
}
