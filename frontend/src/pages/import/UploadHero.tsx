import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, Bus, HeartPulse, Home, Lock, ShoppingBag, ShoppingBasket, UploadCloud, Utensils } from 'lucide-react';
import { PDF_PASSWORD_HINT, UNREAD_LAYOUT_REVIEW_CONSENT, UNREAD_LAYOUT_REVIEW_MESSAGE, UNREAD_LAYOUT_TITLE } from '../../api/importFailureMessages';
import type { ImportSessionSummary } from '../../api/endpoints';
import { WhatStoppedYou } from '../../components/activation/WhatStoppedYou';
import { DiscardReasonPicker } from '../../components/DiscardReasonPicker';
import { GlassPanel } from '../../components/GlassPanel';
import { ImportProgress } from '../../components/ImportProgress';
import { PasswordInput } from '../../components/PasswordInput';
import { ConfirmDialog, Skeleton } from '../../design-system';
import type { DiscardReason } from '../../lib/discardReasons';
import { longMonth } from '../../lib/statementMonths';
import { spanText } from '../../lib/statementTimeline';
import { trackNavigation } from '../../lib/trackNavigation';
import { toLocalDateString } from '../../utils/date';
import { dayAndTime, payments } from './importText';
import type { useStatementUpload } from './useStatementUpload';

type Upload = ReturnType<typeof useStatementUpload>;

/** "November", "November 2025" in another year, "16 Jul to 15 Aug", or null when the file prints no dates. */
function periodName(s: ImportSessionSummary, today: string): string | null {
  if (!s.periodStart || !s.periodEnd) return null;
  const thisYear = s.periodEnd.slice(0, 4) === today.slice(0, 4);
  const month = s.periodStart.slice(0, 7);
  return month === s.periodEnd.slice(0, 7) ? longMonth(month, !thisYear) : spanText(s.periodStart, s.periodEnd, !thisYear);
}

/** What an unfinished import is called, and one line about it. */
function describe(s: ImportSessionSummary, today = toLocalDateString(new Date())): { title: string; line: string } {
  const period = periodName(s, today);
  const named = period !== null && !!s.bankName;
  const parts = [named ? s.bankName! : null, payments(s.rowCount)];
  if (s.openQuestions) parts.push(`${s.openQuestions} ${s.openQuestions === 1 ? 'needs' : 'need'} an answer`);
  return {
    title: named ? `Your ${period} statement is ready to check` : `${s.fileName} is ready to check`,
    line: `${parts.filter(Boolean).join(', ')}. Removed on ${dayAndTime(s.expiresAt)}.`,
  };
}

const PAPER = [
  [Briefcase, '#4d7c0f', 72, 34], [Home, '#7c3aed', 50, 30], [ShoppingBasket, '#16a34a', 64, 20], [Utensils, '#ea580c', 44, 18],
  [Bus, '#0369a1', 58, 16], [HeartPulse, '#dc2626', 40, 24], [ShoppingBag, '#db2777', 66, 28],
] as const;

/** A drawing of a statement. It says nothing about the person's own. */
export function Paper({ kind = '' }: { kind?: '' | 'is-reading' | 'is-locked' | 'is-blank' }) {
  return (
    <div className={`import-paper ${kind}`} aria-hidden="true">
      <div><b /><i /></div>
      <ul>
        {PAPER.map(([Icon, colour, name, amount], i) => (
          <li key={colour}>
            <span style={{ background: `color-mix(in oklab, ${colour} 15%, #fff)`, color: colour }}><Icon size={13} /></span>
            <i style={{ width: `${name}%` }} />
            <i className={i === 0 ? 'is-in' : 'is-out'} style={{ width: amount }} />
          </li>
        ))}
      </ul>
      {kind === 'is-locked' && <span className="import-lock"><Lock size={28} /></span>}
    </div>
  );
}

function PasswordForm({ upload, onOther }: { upload: Upload; onOther: () => void }) {
  const state = upload.state as Extract<Upload['state'], { kind: 'locked' }>;
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  // On opening, and again after a wrong one, with what was typed selected.
  useEffect(() => { if (!state.busy) { box.current?.focus(); box.current?.select(); } }, [state]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); upload.submitPassword(password, keep); }}>
      <h2 className="import-title">This PDF is locked</h2>
      <p className="import-line">{state.file.name}. Enter the password your bank uses for it.</p>
      <div className="import-password">
        <div className="flex-1 basis-[230px]">
          <label htmlFor="statement-password" className="sr-only">Statement password</label>
          <PasswordInput
            id="statement-password" ref={box} value={password} onChange={setPassword} disabled={state.busy} autoComplete="off"
            aria-describedby="statement-password-wrong statement-password-hint"
          />
        </div>
        <button type="submit" disabled={state.busy || !password} className="flow-button min-h-[46px]">{state.busy ? 'Opening…' : 'Open statement'}</button>
      </div>
      <p id="statement-password-wrong" role="alert" className="import-line is-amber empty:hidden">
        {state.wrong && !state.busy ? "That password didn't open this statement — check it and try again." : ''}
      </p>
      <p id="statement-password-hint" className="import-line text-[13px]">{PDF_PASSWORD_HINT}</p>
      {upload.canKeepPassword && (
        <label className="import-keep">
          <input type="checkbox" checked={keep} disabled={state.busy} onChange={(e) => setKeep(e.target.checked)} />
          <span>
            <span className="block text-[#F4F1EC]">Keep this password so Fynora can read this statement again later</span>
            Stored encrypted, only for this statement. It lets us re-read the statement when we improve how statements are read,
            and lets our team check it if the import has a problem on our side. Remove it any time in Settings → Data. If you
            leave this off and our team has to check the statement, we may ask for it again.
          </span>
        </label>
      )}
      <button type="button" disabled={state.busy} onClick={onOther} className="flow-link mt-2 min-h-[44px]">Choose a different file</button>
    </form>
  );
}

export interface UploadHeroProps {
  upload: Upload;
  /** Unfinished imports, newest first. Undefined while they load. */
  sessions: ImportSessionSummary[] | undefined;
  /** Undefined while it is not known. */
  hasStatements: boolean | undefined;
  free: boolean;
  onReady: (sessionId: string) => void;
  /** Opens the import again; `finishing` is the one being opened. */
  onFinish: (sessionId: string) => void;
  finishing: string | null;
  onDiscard: (sessionId: string, reason: DiscardReason | null) => Promise<unknown>;
  stepsOpen: boolean;
  onSteps: () => void;
}

/** The dark card on the import page: the one thing to do now. A file can be dropped anywhere on the page. */
export function UploadHero({
  upload, sessions, hasStatements, free, onReady, onFinish, finishing, onDiscard, stepsOpen, onSteps,
}: UploadHeroProps) {
  const { state } = upload;
  const input = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [over, setOver] = useState(false);
  const [discarding, setDiscarding] = useState<ImportSessionSummary | null>(null);
  const [reason, setReason] = useState<DiscardReason | null>(null);
  const [gone, setGone] = useState<string | null>(null);

  const loading = state.kind === 'choose' && (sessions === undefined || hasStatements === undefined);
  const [next, ...others] = [...(sessions ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const kind = state.kind !== 'choose' ? state.kind : loading ? 'loading' : next ? 'unfinished' : hasStatements ? 'add' : 'first';

  // Each new situation is announced by its title. Not when the page opens or fills in.
  const shown = `${kind}${state.kind === 'job' && state.over ? '-over' : ''}`;
  const before = useRef(shown);
  useEffect(() => {
    const was = before.current;
    before.current = shown;
    if (was !== shown && was !== 'loading' && kind !== 'locked') title.current?.focus();
  }, [shown, kind]);

  const { choose } = upload;
  useEffect(() => {
    const files = (e: DragEvent) => !!e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files');
    // Always stopped, busy or not: the browser would otherwise open the file and leave the page.
    const onOver = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(true); } };
    const onLeave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const onDrop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      setOver(false);
      choose(Array.from(e.dataTransfer!.files));
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [choose]);

  const pick = () => input.current?.click();
  const heading = (text: string) => <h2 ref={title} tabIndex={-1} className="import-title">{text}</h2>;
  const steps = (text: string) => (
    <button type="button" aria-expanded={stepsOpen} onClick={onSteps} className="flow-link min-h-[44px]">{text}</button>
  );
  const chooseButton = (text: string) => (
    <button type="button" onClick={pick} className="flow-button inline-flex min-h-[46px] items-center justify-center gap-2 px-6">
      <UploadCloud size={18} aria-hidden="true" />{text}
    </button>
  );
  const finishButton = (s: ImportSessionSummary, className: string) => (
    <button type="button" onClick={() => onFinish(s.id)} disabled={finishing !== null} aria-busy={finishing === s.id} className={className}>
      {finishing === s.id ? 'Opening…' : 'Finish checking'}
    </button>
  );
  const freeLine = free && <p className="import-line text-[13px]">On the Free plan, use a statement of one month.</p>;
  const history = (
    <Link to="/app/statements" onClick={() => trackNavigation('statement-history', 'contextual')} className="flow-link min-h-[44px]">See it in Statement History</Link>
  );

  let content: ReactNode;
  let paper: ReactNode = <Paper />;
  switch (kind) {
    case 'loading':
      content = <Skeleton.Region label="Loading"><Skeleton.Block className="h-9 w-3/4 opacity-20" /><Skeleton.Block className="mt-5 h-11 w-40 opacity-20" /></Skeleton.Region>;
      break;
    case 'uploading': {
      const { fileName, percent } = state as Extract<Upload['state'], { kind: 'uploading' }>;
      paper = <Paper kind="is-reading" />;
      content = (
        <>
          {/* The direct way reads the file inside the same request, so a full bar still means waiting. */}
          {heading(percent < 100 ? 'Uploading your statement' : 'Reading your statement')}
          <p className="import-line">{fileName}</p>
          <div className="import-bar" role="progressbar" aria-label="Upload" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
          <p className="import-line text-[13px]">Keep this page open until the upload finishes.</p>
        </>
      );
      break;
    }
    case 'job': {
      const job = state as Extract<Upload['state'], { kind: 'job' }>;
      paper = <Paper kind={job.over === 'failed' ? 'is-blank' : job.over ? '' : 'is-reading'} />;
      content = (
        <>
          {upload.passwordNotKept && <p className="import-line mb-3" role="status">This statement isn't password protected, so there was no password to keep.</p>}
          <ImportProgress
            key={job.jobId} jobId={job.jobId} titleRef={title} onReady={onReady} onGaveUp={upload.jobEnded}
            rememberedPassword={upload.heldPassword} onForgetPassword={upload.forgetHeldPassword}
            actions={(
              <div className="import-actions">
                {job.over === 'failed' ? <>{chooseButton('Choose another file')}{steps('How to download it')}</> : <>{chooseButton('Add another statement')}{history}</>}
              </div>
            )}
          />
        </>
      );
      break;
    }
    case 'locked':
      paper = <Paper kind="is-locked" />;
      content = <PasswordForm upload={upload} onOther={pick} />;
      break;
    case 'review-offer': {
      const { file, busy } = state as Extract<Upload['state'], { kind: 'review-offer' }>;
      content = (
        <>
          {heading(UNREAD_LAYOUT_TITLE)}
          <p className="import-line">{file.name}</p>
          <p className="import-line">{UNREAD_LAYOUT_REVIEW_MESSAGE}</p>
          <p className="import-line text-[13px]">{UNREAD_LAYOUT_REVIEW_CONSENT}</p>
          <div className="import-actions">
            <button type="button" disabled={busy} onClick={upload.sendForReview} className="flow-button min-h-[46px] px-6">{busy ? 'Sending…' : 'Keep password and send for review'}</button>
            <button type="button" disabled={busy} onClick={pick} className="flow-link min-h-[44px]">Choose a different file</button>
          </div>
        </>
      );
      break;
    }
    case 'refused': {
      const no = state as Extract<Upload['state'], { kind: 'refused' }>;
      paper = <Paper kind="is-blank" />;
      content = (
        <>
          {heading(no.title)}
          <p role="alert" className={`import-line ${no.amber ? 'is-amber' : 'is-red'}`}>{no.message}</p>
          <div className="import-actions">
            {no.again && <button type="button" onClick={() => choose([no.again!])} className="flow-button min-h-[46px] px-6">Try again</button>}
            {no.again ? <button type="button" onClick={pick} className="flow-link min-h-[44px]">Choose another file</button> : chooseButton('Choose another file')}
            {no.upgrade
              ? <Link to="/app/billing" onClick={() => trackNavigation('subscription', 'contextual')} className="flow-link min-h-[44px]">See Plus</Link>
              : steps('How to download it')}
          </div>
        </>
      );
      break;
    }
    case 'unfinished': {
      const about = describe(next);
      content = (
        <>
          {heading(about.title)}
          <p className="import-line">{about.line}</p>
          <div className="import-actions">
            {finishButton(next, 'flow-button min-h-[46px] px-6')}
            <button type="button" onClick={() => setDiscarding(next)} className="flow-link min-h-[44px]">Discard it</button>
          </div>
          <p className="import-line text-[13px]">Nothing is added until you finish.</p>
        </>
      );
      break;
    }
    case 'first':
      content = (
        <>
          {heading('See where your money went last month')}
          <p className="import-line">Download last month's statement from your bank, then choose it here. Bank or credit card, PDF or CSV.</p>
          <div className="import-actions">{chooseButton('Choose a file')}{steps('Get it from your bank')}</div>
          <p className="import-line text-[13px]">You check everything before any of it is added.</p>
          {freeLine}
        </>
      );
      break;
    default:
      content = (
        <>
          {heading('Add a statement')}
          <p className="import-line">Choose a file, or drop it anywhere on this page. Bank or credit card, PDF or CSV. Fynora works out which account it belongs to.</p>
          <div className="import-actions">{chooseButton('Choose a file')}{steps('Get it from your bank')}</div>
          <p className="import-line text-[13px]">You check everything before any of it is added.</p>
          {freeLine}
        </>
      );
  }

  const ask = state.kind === 'refused' ? state.ask : state.kind === 'job' && state.over === 'failed' ? 'REFUSED' as const : null;
  const dropHere = kind === 'first' || kind === 'add';
  return (
    <div className="grid content-start gap-[18px]">
      <section
        aria-label="Add a statement" data-testid="upload-hero"
        className={`flow-hero import-hero${kind === 'first' ? ' is-first' : ''}${dropHere ? ' is-drop' : ''}${over ? ' is-over' : ''}`}
      >
        <div>{content}</div>
        {paper}
      </section>
      <input
        ref={input} type="file" accept=".csv,.pdf" className="hidden" tabIndex={-1} aria-label="Statement file" data-testid="statement-file"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          // Cleared, so choosing the same file again still counts as a choice.
          e.target.value = '';
          choose(files);
        }}
      />
      {gone && <p role="alert" className="text-sm text-danger">{gone}</p>}
      {ask && <div className="glass-panel empty:hidden"><WhatStoppedYou key={state.kind === 'job' ? state.jobId : ask} moment={ask} /></div>}
      {kind === 'unfinished' && (
        <GlassPanel aria-labelledby="add-another" className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex-1 basis-[220px]">
            <h2 id="add-another" className="font-display text-base font-semibold text-ink">Add another statement</h2>
            <p className="text-[13px] text-muted">Drop it anywhere on this page, or choose a PDF or CSV from your bank.</p>
            {free && <p className="text-[13px] text-muted">On the Free plan, use a statement of one month.</p>}
          </div>
          <button type="button" onClick={pick} className="dash-button min-h-[44px] gap-2"><UploadCloud size={18} aria-hidden="true" />Choose a file</button>
        </GlassPanel>
      )}
      {kind === 'unfinished' && others.length > 0 && (
        <GlassPanel aria-labelledby="also-unfinished">
          <h2 id="also-unfinished" className="font-display text-base font-semibold text-ink">Also not finished</h2>
          <ul>
            {others.map((s) => {
              const about = describe(s);
              return (
                <li key={s.id} aria-label={about.title} className="flex flex-wrap items-center gap-x-4 border-t border-ink/10 py-2 first:border-0">
                  <div className="min-w-0 flex-1 basis-[220px]">
                    <p className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{about.title}</p>
                    <p className="text-[13px] text-muted">{about.line}</p>
                  </div>
                  {finishButton(s, 'dash-button min-h-[44px]')}
                  <button type="button" onClick={() => setDiscarding(s)} className="dash-link min-h-[44px]">Discard</button>
                </li>
              );
            })}
          </ul>
        </GlassPanel>
      )}
      {discarding && (
        <ConfirmDialog
          title="Discard this unfinished import?" message="You can upload the statement again later." confirmLabel="Discard" danger
          onConfirm={() => {
            setGone(null);
            onDiscard(discarding.id, reason).catch(() => setGone("We couldn't discard this unfinished import. Please try again."));
            setDiscarding(null);
            setReason(null);
          }}
          onCancel={() => { setDiscarding(null); setReason(null); }}
        >
          <DiscardReasonPicker value={reason} onChange={setReason} />
        </ConfirmDialog>
      )}
    </div>
  );
}
