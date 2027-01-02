import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { CODE_LENGTH, CodeBoxes } from '../../components/CodeBoxes';
import { HEADING, LINK, PRIMARY, SUB } from './styles';

/** Why a code did not get through. `wrong` asks for another code; anything else can be tried again as it is. */
export interface CodeProblem { text: string; wrong: boolean }

interface CodeStepProps {
  number: string | null;
  code: string;
  onCode: (code: string) => void;
  /** `done`: confirmed, and on the way into the app. */
  stage: 'sending' | 'ready' | 'checking' | 'done';
  problem: CodeProblem | null;
  /** The last request for a new code failed; the code sent before it still works. */
  sendError: string | null;
  /** The code has been accepted and only our own answer is missing, so it can't be changed any more. */
  accepted: boolean;
  onRetry: () => void;
  onResend: () => void;
  secondsToResend: number;
  onChangeNumber: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  codeRef: RefObject<HTMLInputElement | null>;
  boxesRef: RefObject<HTMLDivElement | null>;
}

/** The six boxes, for the number on the account and for a changed one. The sixth digit checks the code. */
export function CodeStep({
  number, code, onCode, stage, problem, sendError, accepted, onRetry, onResend, secondsToResend, onChangeNumber,
  headingRef, codeRef, boxesRef,
}: CodeStepProps) {
  const sending = stage === 'sending';
  // Leaving while a code is being checked would bring its answer to something already left.
  const held = stage === 'checking' || stage === 'done' ? 'invisible' : '';
  // Also after going to Change number and back, where the digits are kept and the reason is not.
  const canRetry = stage === 'ready' && code.length === CODE_LENGTH && !problem?.wrong;

  const retryRef = useRef<HTMLButtonElement>(null);
  // The button that was pressed is gone by the time its answer comes, and focus with it.
  useLayoutEffect(() => {
    if ((problem || sendError) && document.activeElement === document.body) (retryRef.current ?? codeRef.current)?.focus();
  }, [problem, sendError, codeRef]);

  let status: ReactNode = 'Use the code from our latest text.';
  if (sending) status = 'This can take a few seconds.';
  else if (stage === 'checking') status = <Checking />;
  else if (stage === 'done') status = 'Number verified';
  const alert = problem?.text ?? sendError;
  const quiet = stage === 'ready' && alert;

  return (
    <>
      <h1 ref={headingRef} tabIndex={-1} className={HEADING}>{sending ? 'Sending your code' : 'Enter the code we sent you'}</h1>
      <p id="code-number" className={SUB}>
        {number && <span className="font-semibold text-ink tabular-nums">{sending && <span className="font-normal text-muted">To </span>}{number}</span>}
        <button type="button" onClick={onChangeNumber} className={`${LINK} ${held}`} aria-label="Change number">Change</button>
      </p>

      <div className="mt-6">
        <CodeBoxes
          value={code}
          onChange={onCode}
          state={sending ? 'waiting' : stage !== 'ready' ? stage : problem?.wrong ? 'wrong' : 'idle'}
          startsOver={code.length === CODE_LENGTH}
          readOnly={accepted || stage === 'done'}
          describedBy="code-number code-status"
          inputRef={codeRef}
          boxesRef={boxesRef}
        />
      </div>

      <div className="mx-auto mt-4 min-h-11 max-w-[22rem] text-sm">
        {quiet && <p role="alert" className="font-medium text-danger">{alert}</p>}
        <p id="code-status" role="status" className="text-muted">{!quiet && status}</p>
      </div>

      {!sending && (
        <div className={held}>
          {canRetry && <button ref={retryRef} type="button" onClick={onRetry} className={`${PRIMARY} mt-3 mb-1`}>Try again</button>}
          <button type="button" onClick={onResend} disabled={secondsToResend > 0} className={LINK}>
            {secondsToResend > 0 ? `Send a new code in ${secondsToResend}s` : 'Send a new code'}
          </button>
          {secondsToResend === 0 && (
            <p className="text-xs text-muted">Texts can take a minute or two. Only the newest code works.</p>
          )}
        </div>
      )}
    </>
  );
}

const SLOW_MS = 3_000;

/** Mounted for as long as one check lasts. */
function Checking() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(id);
  }, []);
  return slow ? 'Still checking. Please keep this open.' : 'Checking…';
}
