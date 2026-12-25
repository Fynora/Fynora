import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { FynAnswer, FynCard } from '../../api/endpoints';
import { asOfLine, columnsOf, isKnownShape, lineOf, linesOf, type CardLine, type MonthColumn, type Tone } from '../../lib/fyn';
import { trackNavigation } from '../../lib/trackNavigation';

/** How many rows show before "Show all". One more than this is shown whole: a button would take its place. */
const FIRST_ROWS = 8;

const TONE: Record<Tone, string> = { out: 'is-out', in: 'is-in', ink: '' };

function Row({ line, strong = false, focusRef }: { line: CardLine; strong?: boolean; focusRef?: React.Ref<HTMLLIElement> }) {
  return (
    <li ref={focusRef} tabIndex={focusRef ? -1 : undefined} className="fyn-row">
      <span className={`min-w-0 [overflow-wrap:anywhere] ${strong ? 'font-semibold' : ''}`}>
        <span className="mr-2">{line.label}</span>
        {line.words && <span className="inline-block text-sm font-normal text-muted">{line.words}</span>}
      </span>
      <span className={`fyn-amount ${TONE[line.tone]}`}>{line.amount ?? <span className="font-normal text-muted">Not known</span>}</span>
      {line.bar !== null && (
        <span aria-hidden="true" className="fyn-bar"><i className={line.over ? 'is-over' : ''} style={{ width: `${line.bar}%` }} /></span>
      )}
    </li>
  );
}

function Rows({ lines, total }: { lines: CardLine[]; total: CardLine | null }) {
  const [all, setAll] = useState(false);
  const folded = lines.length > FIRST_ROWS + 1 && !all;
  // The button that was pressed is gone, so focus goes to the first row it brought.
  const firstNew = useRef<HTMLLIElement>(null);
  useEffect(() => { if (all) firstNew.current?.focus(); }, [all]);
  if (lines.length === 0 && !total) return null;
  return (
    <>
      <ul>
        {(folded ? lines.slice(0, FIRST_ROWS) : lines).map((line, i) => (
          <Row key={`${line.label}|${i}`} line={line} focusRef={all && i === FIRST_ROWS ? firstNew : undefined} />
        ))}
        {total && <Row line={total} strong />}
      </ul>
      {folded && <button type="button" className="look-text min-h-[44px]" onClick={() => setAll(true)}>{`Show all ${lines.length}`}</button>}
    </>
  );
}

const spoken = (c: MonthColumn) =>
  `${c.label}: ${c.amount ?? 'not known'}${c.partial && c.amount ? ', part of the month' : ''}`;

function Months({ columns }: { columns: MonthColumn[] }) {
  return (
    <ul aria-label="By month" className="fyn-months">
      {columns.map((c) => (
        <li key={c.label} aria-label={spoken(c)}>
          <span aria-hidden="true" className="fyn-month-amount">{c.amount ?? '–'}</span>
          <span aria-hidden="true" className="fyn-month-track">
            <i className={`${c.asked ? 'is-asked' : ''} ${c.partial ? 'is-partial' : ''}`} style={{ height: `${c.bar}%` }} />
          </span>
          <span aria-hidden="true" className={c.asked ? 'font-semibold text-ink' : ''}>{c.short}</span>
        </li>
      ))}
    </ul>
  );
}

function Card({ card, today }: { card: FynCard; today: string }) {
  const columns = columnsOf(card);
  const months = card.shape === 'MONTHS' && !columns ? linesOf(card, card.months) : [];
  const asOf = asOfLine(card, today);
  return (
    <section className="glass-panel fyn-card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 pb-2.5">
        <h3 className="text-[15px] font-semibold text-ink">{card.title}</h3>
        {asOf && <span className="text-sm text-muted">{asOf}</span>}
      </div>
      {columns && <Months columns={columns} />}
      {months.length > 0 && <Rows lines={months} total={null} />}
      <Rows lines={linesOf(card)} total={card.total && lineOf(card, card.total, null)} />
      {card.notes.map((note) => <p key={note} className="pt-2.5 text-sm leading-normal text-muted">{note}</p>)}
    </section>
  );
}

/** One answer: its sentence, what is missing behind it, and the figures. The server worked out all of them. */
export function FynAnswerView({ answer, today, onLeave }: { answer: FynAnswer; today: string; onLeave?: () => void }) {
  return (
    <div>
      <p className="fyn-sentence">{answer.sentence}</p>
      {answer.cards.filter(isKnownShape).map((card, i) => <Card key={i} card={card} today={today} />)}
      {(answer.note || answer.offerStatement) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 text-[15px] leading-normal text-ink">
          {answer.note && <p>{answer.note}</p>}
          {answer.offerStatement && (
            <Link to="/app/import" className="look-text inline-flex min-h-[44px] items-center"
              onClick={() => { trackNavigation('import-statement', 'contextual'); onLeave?.(); }}>Add statement</Link>
          )}
        </div>
      )}
    </div>
  );
}
