import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fynApi, type FynHome, type FynQuestion } from '../../api/endpoints';
import { Skeleton } from '../../design-system';
import { useDelayedLoading } from '../../hooks/useDelayedLoading';
import { trackNavigation } from '../../lib/trackNavigation';
import { SectionFailed } from '../../pages/dashboard/SectionCard';
import { toLocalDateString } from '../../utils/date';
import { useInsightsEvents } from '../insights/useInsightsEvents';
import { WorthALook } from '../insights/WorthALook';
import { FynAnswerView } from './FynAnswerView';
import { FynBox } from './FynBox';
import { FYN_HOME, type FynChat, type FynTurn } from './useFynChat';

function Questions({ questions, busy, onAsk }: { questions: FynQuestion[]; busy: boolean; onAsk: (q: FynQuestion) => void }) {
  if (questions.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {questions.map((q) => (
        // aria-disabled, not disabled: the button just pressed keeps the keyboard's place.
        <button key={q.text} type="button" aria-disabled={busy || undefined} className="ask-pill fyn-pill" onClick={() => onAsk(q)}>{q.text}</button>
      ))}
    </div>
  );
}

/** What is worth checking, how far the statements reach, and questions that have an answer. */
function Start({ home, chat, onLeave }: { home: FynHome; chat: FynChat; onLeave: () => void }) {
  const track = useInsightsEvents();
  if (!home.hasRecords) {
    return (
      <div className="glass-panel">
        <p className="fyn-sentence">Add a statement to ask me about your spending, budgets and balance.</p>
        <Link to="/app/import" className="dash-button mt-4 min-h-[44px] text-ink"
          onClick={() => { trackNavigation('import-statement', 'contextual'); onLeave(); }}>Add statement</Link>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <WorthALook month={null} track={track} brief={{ covered: home.covered, onLeave }} />
      {home.questions.length > 0 && (
        <div>
          <h2 className="mb-2.5 text-[15px] font-semibold text-ink">Or ask</h2>
          <Questions questions={home.questions} busy={chat.waiting} onAsk={chat.ask} />
        </div>
      )}
    </div>
  );
}

function Thumbs({ turn, chat }: { turn: FynTurn; chat: FynChat }) {
  const thumb = (value: 'HELPFUL' | 'NOT_HELPFUL', label: string, Icon: typeof ThumbsUp) => (
    <button type="button" aria-label={label} title={label} aria-pressed={turn.feedback === value} className="fyn-icon"
      onClick={() => chat.rate(turn, value)}><Icon size={17} aria-hidden="true" /></button>
  );
  return <div className="-ml-3 mt-1 flex">{thumb('HELPFUL', 'Helpful', ThumbsUp)}{thumb('NOT_HELPFUL', 'Not helpful', ThumbsDown)}</div>;
}

function Turn({ turn, chat, last, today, onLeave }: { turn: FynTurn; chat: FynChat; last: boolean; today: string; onLeave: () => void }) {
  return (
    <div data-turn={turn.key} className="scroll-mt-4">
      {turn.question && (
        <p className="fyn-question">
          {turn.attachment && <span className="mb-1 block text-sm opacity-80">{turn.attachment}</span>}
          {turn.question}
        </p>
      )}
      {turn.state === 'waiting' && <p className="text-[15px] text-muted">{turn.doing}</p>}
      {turn.state === 'failed' && (
        <div className="text-[15px] text-ink">
          <p>{turn.error}</p>
          {turn.again && last && <button type="button" className="look-text min-h-[44px]" onClick={turn.again}>Try again</button>}
          {turn.aiOff && <Link to="/app/settings?tab=data" className="look-text inline-flex min-h-[44px] items-center"
            onClick={() => { trackNavigation('settings', 'contextual'); onLeave(); }}>Open Settings</Link>}
        </div>
      )}
      {turn.state === 'done' && (
        <>
          {turn.answer ? <FynAnswerView answer={turn.answer} today={today} onLeave={onLeave} />
            : <p className="fyn-sentence whitespace-pre-wrap">{turn.reply}</p>}
          {turn.messageId && <Thumbs turn={turn} chat={chat} />}
          {last && <div className="mt-2"><Questions questions={turn.next} busy={chat.waiting} onAsk={chat.ask} /></div>}
        </>
      )}
    </div>
  );
}

function spokenNow(turn: FynTurn | undefined): string {
  if (!turn?.live) return '';
  return turn.state === 'waiting' ? turn.doing : turn.state === 'failed' ? turn.error ?? '' : turn.reply;
}

/** Fyn's opening screen or a chat, with the question box under it. The panel and the full page both draw this. */
export function FynView({ chat, onLeave }: { chat: FynChat; /** A link out of Fyn was used. */ onLeave: () => void }) {
  const homeQ = useQuery({ queryKey: FYN_HOME, queryFn: () => fynApi.home() });
  const showSkeleton = useDelayedLoading(homeQ.isLoading || chat.opening === 'loading');
  const today = toLocalDateString(new Date());
  const { turns } = chat;
  const last = turns[turns.length - 1];

  // A new question goes to the top of what can be seen, so its answer opens under it.
  const list = useRef<HTMLDivElement>(null);
  const newest = last?.live ? last.key : null;
  useEffect(() => {
    if (newest) list.current?.querySelector(`[data-turn="${newest}"]`)?.scrollIntoView?.({ block: 'start' });
  }, [newest]);

  const home = homeQ.data;
  const loading = (
    <Skeleton.Region label="Loading Fyn">
      {showSkeleton && <div className="space-y-3"><Skeleton.Block className="h-8 w-2/3" /><Skeleton.Block className="h-40 w-full" /></div>}
    </Skeleton.Region>
  );
  return (
    <>
      <p role="status" className="sr-only">{spokenNow(last)}</p>
      <div ref={list} className="fyn-scroll">
        {chat.opening === 'loading' ? loading : chat.opening === 'failed' ? (
          <div className="py-5 text-[15px]">
            <p className="text-ink">We couldn't open this chat.</p>
            <button type="button" className="look-text min-h-[44px]" onClick={chat.fresh}>New chat</button>
          </div>
        ) : turns.length > 0 ? (
          <div className="space-y-7">
            {turns.map((turn, i) => (
              <Turn key={turn.key} turn={turn} chat={chat} last={i === turns.length - 1} today={today} onLeave={onLeave} />
            ))}
          </div>
        ) : home ? <Start home={home} chat={chat} onLeave={onLeave} />
          : homeQ.isError ? <SectionFailed text="We couldn't load Fyn." onRetry={() => void homeQ.refetch()} /> : loading}
      </div>
      {home?.hasRecords && chat.opening !== 'failed' && (
        <div className="fyn-foot"><FynBox typed={home.typed} busy={chat.waiting} onSend={chat.type} onLeave={onLeave} /></div>
      )}
    </>
  );
}
