import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useElementWidth } from '../../hooks/useElementWidth';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { EXAMPLE_MONTH, type FirstStatementAction, type FirstStatementCard } from '../../lib/firstStatement';
import { navigateToResumeSession } from '../../lib/importNavState';
import { headline } from '../../lib/moneyFlow';
import { trackNavigation } from '../../lib/trackNavigation';
import { FlowBar } from './FlowBar';
import { barParts, describePart } from './flowLayout';
import { AboveBar } from './MoneyFlowHero';
import { rupees } from './rupees';

const LOOK = { now: 'is-now', you: 'is-you', moving: 'is-moving' } as const;

/** The hero before the first statement: where the customer's own upload is, or how to begin. Null while that loads. */
export function FirstStatement({ card }: { card: FirstStatementCard | null }) {
  return (
    <section aria-label="Your first statement" aria-busy={card === null || undefined} className="flow-hero">
      {/* Here from the start, so a statement that becomes ready while the page is open is read out. */}
      <div role="status">
        {card ? (
          <>
            <p className="flow-sentence">{card.title}</p>
            <p className="mt-3 max-w-[56ch] text-[0.9375rem] text-[#D3CEC4] [overflow-wrap:anywhere]">{card.line}</p>
          </>
        ) : <p className="sr-only">Loading your first statement</p>}
      </div>
      {card ? <Rest card={card} /> : (
        <div aria-hidden="true">
          <i className="flow-wait h-9 w-4/5 max-w-xl" />
          <i className="flow-wait mt-3 h-5 w-1/2 max-w-sm" />
          <i className="flow-wait mt-6 h-11 w-40" />
        </div>
      )}
    </section>
  );
}

function Rest({ card }: { card: FirstStatementCard }) {
  return (
    <>
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        {card.button && <Go to={card.button} id={card.id} className="flow-button inline-flex min-h-[46px] items-center px-6 text-center" />}
        {card.link && <Go to={card.link} id={card.id} className="flow-link min-h-[44px]" />}
        {card.note && <p className="text-[0.8125rem] text-[#B5B2A9]">{card.note}</p>}
      </div>
      {card.steps && (
        <div className="flow-way-room"><ol aria-label="Where your statement is" className="flow-way">
          {card.steps.map((name, i) => (
            <li key={name} aria-current={i === card.step ? 'step' : undefined} className={i < card.step ? 'is-done' : i === card.step ? LOOK[card.look] : ''}>
              {name}{i < card.step && <span className="sr-only">, done</span>}
            </li>
          ))}
        </ol></div>
      )}
      {card.example && <Example name={card.example} />}
    </>
  );
}

function Go({ to, id, className }: { to: FirstStatementAction; id: string | null; className: string }) {
  const navigate = useNavigate();
  if (to.does === 'review') {
    return <button type="button" onClick={() => navigateToResumeSession(navigate, id!)} className={className}>{to.label}</button>;
  }
  if (to.does === 'import') {
    return <Link to="/app/import" onClick={() => trackNavigation('import-statement', 'contextual')} className={className}>{to.label}</Link>;
  }
  return <Link to={`/app/imports/${id}`} className={className}>{to.label}</Link>;
}

/** A made-up month in the real drawing. Its label is on its edge and in its name, so nobody takes it for their own. */
function Example({ name }: { name: string }) {
  const list = !useMediaQuery('(min-width: 760px)');
  const [measure, space] = useElementWidth();
  const [selected, setSelected] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const drawn = barParts(EXAMPLE_MONTH, { ...space, list });
  const active = drawn.find((p) => p.part.key === pointed) ?? drawn.find((p) => p.part.key === selected);
  return (
    <div role="group" aria-label={name} className="flow-example">
      <p className="flow-example-name">{name}</p>
      <p className="font-display text-xl font-semibold leading-snug tracking-[-0.02em]">{headline(EXAMPLE_MONTH)}</p>
      <div ref={measure}>
        <AboveBar flow={EXAMPLE_MONTH} drawn={drawn} />
        <FlowBar flow={EXAMPLE_MONTH} drawn={drawn} list={list} fill reshaping={false} activeKey={active?.part.key ?? null}
          selectedKey={selected} onSelect={setSelected} onPoint={setPointed} />
      </div>
      <p className="flow-detail">
        {active ? (
          <span><b className="font-semibold text-[#F4F1EC]">{active.part.name} {rupees(active.part.shown)}</b>, {describePart(EXAMPLE_MONTH, active.part).share}.</span>
        ) : list ? 'Tap a part to see its share.' : 'Point at a part to see its share.'}
      </p>
    </div>
  );
}
