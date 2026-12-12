import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { exitSurveyApi, type ExitSurveyCard, type ExitSurveyReason } from '../api/endpoints';
import { EXIT_SURVEY_MAX_COMMENT, EXIT_SURVEY_REASONS, exitSurveyIntro } from '../lib/exitSurvey';
import { Button, FinoraCard } from '../design-system';

/**
 * "Why didn't you continue your paid plan?" (spec: docs/superpowers/specs/2026-12-12-subscription-exit-survey-design.md).
 * A card in the page, never a pop-up. The server decides who sees it and how often; this renders nothing otherwise, and
 * nothing while that is loading or could not be fetched.
 *
 * Only "Send feedback" can show an error, because the customer has typed something. Saying the card was seen, and
 * "Not now", fail silently: asking why someone left must never become one more thing in their way.
 */
export function SubscriptionExitCard() {
  const { data, isFetchedAfterMount } = useQuery({
    // Under 'entitlements', so whatever refreshes the customer's plan (a purchase here, or a billing change noticed
    // from another device) also asks again whether to show this. Someone who has paid must not be told it ended.
    queryKey: ['entitlements', 'subscription-exit-survey'], queryFn: () => exitSurveyApi.current(),
  });
  // From the first reason picked, the card stays as it is: a refetch that says "nothing to show" (answered on another
  // device, switched off) must not take away what the customer is typing.
  const [held, setHeld] = useState<ExitSurveyCard | null>(null);
  // Which showing was closed here, so the next one can still appear on a page left open for a week.
  const [closed, setClosed] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // Only an answer fetched for this visit: a cached card may already be answered or put off.
  const card = held ?? (isFetchedAfterMount ? data : null);
  const showing = card ? `${card.id}:${card.showing}` : null;
  const visible = showing !== null && showing !== closed;

  const reported = useRef<string | null>(null);
  useEffect(() => {
    if (!visible || !card || reported.current === showing) return;
    reported.current = showing;
    exitSurveyApi.shown(card.id, card.showing).catch(() => {});
  }, [visible, card, showing]);

  if (!visible || !card) return null;

  function close() {
    setClosed(showing);
    setHeld(null);
    if (!sent) exitSurveyApi.dismiss(card!.id, card!.showing).catch(() => {});
    setSent(false);
  }

  return (
    <FinoraCard padding="lg" className="relative">
      <button
        type="button"
        onClick={close}
        aria-label="Close"
        className="absolute top-3 right-3 p-2 rounded-md text-muted hover:text-ink hover:bg-bg"
      >
        <X size={16} aria-hidden="true" />
      </button>
      {sent ? (
        <p role="status" className="pr-8 text-sm text-ink">Thank you. Your feedback helps us make Fynora better.</p>
      ) : (
        <ExitSurveyForm card={card} onPicked={() => setHeld(card)} onNotNow={close} onSent={() => setSent(true)} />
      )}
    </FinoraCard>
  );
}

function ExitSurveyForm({ card, onPicked, onNotNow, onSent }: {
  card: ExitSurveyCard; onPicked: () => void; onNotNow: () => void; onSent: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState<ExitSurveyReason | null>(null);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref, not state: a second click in the same tick must not send twice.
  const inFlight = useRef(false);

  async function send() {
    if (!reason || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    try {
      await exitSurveyApi.answer(card.id, reason, comment.trim() || null);
      onSent();
    } catch (e: any) {
      setError(e.response?.data?.message ?? "We couldn't send that. Please try again.");
      setSending(false);
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <div className="max-w-2xl">
      <h2 className="pr-8 text-sm font-semibold text-ink">Help us make Fynora better</h2>
      <p className="mt-1 text-sm text-muted">{exitSurveyIntro(card.planCode)}</p>

      <fieldset className="mt-4" disabled={sending}>
        <legend className="text-sm font-medium text-ink">What was the main reason you didn&apos;t continue?</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {EXIT_SURVEY_REASONS.map((r) => (
            <label
              key={r.key}
              className={`cursor-pointer rounded-lg border px-3 py-2 text-xs transition-colors focus-within:ring-2 focus-within:ring-primary ${
                reason === r.key ? 'border-primary bg-primary-light font-semibold text-primary' : 'border-border text-ink hover:bg-bg'}`}
            >
              <input
                type="radio"
                name={`${id}-reason`}
                value={r.key}
                checked={reason === r.key}
                onChange={() => { setReason(r.key); onPicked(); }}
                className="sr-only"
              />
              {r.label}
            </label>
          ))}
        </div>
      </fieldset>

      {reason && (
        <div className="mt-4">
          <label htmlFor={`${id}-comment`} className="block text-sm font-medium text-ink">
            Anything else you&apos;d like us to know? (Optional)
          </label>
          <textarea
            id={`${id}-comment`}
            aria-describedby={`${id}-help ${id}-count`}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={EXIT_SURVEY_MAX_COMMENT}
            disabled={sending}
            rows={3}
            className="mt-2 w-full resize-y rounded-lg border border-border bg-card px-3 py-2 text-sm text-ink"
          />
          <div className="mt-1 flex justify-between gap-3 text-xs text-muted">
            <span id={`${id}-help`}>Please don&apos;t include sensitive financial information.</span>
            <span id={`${id}-count`} className="shrink-0 tabular-nums">{comment.length}/{EXIT_SURVEY_MAX_COMMENT}</span>
          </div>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-xs text-danger">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-3">
        <Button onClick={send} disabled={!reason} loading={sending}>Send feedback</Button>
        <Button variant="secondary" onClick={onNotNow} disabled={sending}>Not now</Button>
      </div>
    </div>
  );
}
