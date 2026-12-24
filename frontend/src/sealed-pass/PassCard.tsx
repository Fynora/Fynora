import type { ReactNode } from 'react';
import type { PassQuestion } from '../api/endpoints';
import { questionText } from './passCopy';

/**
 * The pass itself: an ivory card in a graphite sleeve (styles: `.pass-*` in index.css, so the
 * ready-made /pass page is drawn before its own script arrives). Closed, the question is left out of
 * the page altogether, not just hidden. With `onOpen` the whole envelope is one button.
 */
export function PassCard({ closed = false, opening = false, question, from, days, note, onOpen, headline }: {
  closed?: boolean;
  /** Just opened: the paper slides up out of the sleeve. */
  opening?: boolean;
  question?: PassQuestion | null;
  /** First name of the sender. Null: no name to show. Undefined: say nothing about who sent it. */
  from?: string | null;
  days?: number;
  note?: ReactNode;
  onOpen?: () => void;
  /** Shown in place of a question. */
  headline?: string;
}) {
  const body = (
    <>
      <span className="pass-paper">
        {from !== undefined && <span className="pass-from">From {from || 'a friend'}</span>}
        {!closed && <span className="pass-question">{headline ?? (question ? questionText(question) : '')}</span>}
      </span>
      <span className="pass-sleeve">
        <span>
          {closed ? <b>Fynora</b> : days !== undefined && <><b>{days} days of Plus</b>{' '}inside</>}
        </span>
        {!closed && note && <span>{note}</span>}
      </span>
    </>
  );
  const className = `pass${closed ? ' pass-closed' : ''}${opening ? ' pass-opening' : ''}`;
  return onOpen
    ? <button type="button" className={className} onClick={onOpen} aria-label="Open the envelope">{body}</button>
    : <div className={className}>{body}</div>;
}
