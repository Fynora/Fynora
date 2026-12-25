import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import type { InsightsComparison, InsightsStep } from '../../api/endpoints';
import { monthName, signed, stairs, type Stair } from '../../lib/insightsPage';
import { ledgerLinkForCategoryId } from '../../lib/ledgerUrlFilters';
import { dayMonth, rupees } from '../../lib/people';
import { trackNavigation } from '../../lib/trackNavigation';
import { lastDayOf } from '../../pages/reportSections/reportFormat';
import type { TrackInsights } from './useInsightsEvents';

const tone = (change: number) => (change > 0 ? 'is-up' : change < 0 ? 'is-down' : '');

function Bar({ change, stair }: { change: number; stair: Stair }) {
  return (
    <span aria-hidden="true" className="step-track">
      <span className={`step-bar dash-fill ${tone(change)}`} style={{ left: `${stair.left}%`, width: `${stair.width}%` }} />
    </span>
  );
}

function Payments({ step, month }: { step: InsightsStep; month: string }) {
  return (
    <>
      <ul className="mt-1">
        {step.payments.map((p) => (
          <li key={p.id} className="flex items-baseline gap-3 py-1.5 text-sm">
            <span className="w-12 flex-none text-[#B5B2A9]">{dayMonth(p.date)}</span>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
            {/* A refund is a negative amount: money that came in. */}
            <span className={`flex-none tabular-nums ${p.amount < 0 ? 'text-[#8ED3AE]' : 'text-[#f87171]'}`}>
              {p.amount < 0 ? signed(-p.amount) : rupees(p.amount)}
            </span>
          </li>
        ))}
      </ul>
      {step.paymentCount > step.payments.length && (
        <p className="mt-1 text-sm text-[#B5B2A9]">
          {`The newest ${step.payments.length} of ${step.paymentCount}. `}
          {step.categoryId && (
            <Link
              to={ledgerLinkForCategoryId(step.categoryId, month, lastDayOf(month))}
              onClick={() => trackNavigation('transactions', 'contextual')} className="flow-link tap text-[#F4F1EC]"
            >
              See all in Transactions
            </Link>
          )}
        </p>
      )}
    </>
  );
}

function Step({ step, stair, month, track }: { step: InsightsStep; stair: Stair; month: string; track: TrackInsights }) {
  const [open, setOpen] = useState(false);
  const [listed, setListed] = useState(false);
  const panelId = useId();
  return (
    <li className="border-t border-white/[0.13]">
      <button
        type="button" aria-expanded={open} aria-controls={open ? panelId : undefined}
        onClick={() => { if (!open) track('INSIGHTS_CATEGORY_OPENED'); setOpen(!open); }}
        className="block w-full pb-3 pt-[11px] text-left"
      >
        <span className="flex items-center gap-2 text-[15px]">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="font-medium">{step.category}</span>{' '}
            {step.newThisMonth && <span className="ml-2 inline-block text-[13px] text-[#B5B2A9]">{`New in ${monthName(month)}`}</span>}
          </span>{' '}
          <span className={`step-amount ${tone(step.change)}`}>{signed(step.change)}</span>
          <ChevronDown size={16} aria-hidden="true" className={`flex-none text-[#B5B2A9] motion-safe:transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
        <Bar change={step.change} stair={stair} />
      </button>
      {open && (
        <div id={panelId} className="pb-3 text-sm leading-normal">
          {step.reason && <p>{step.reason} {step.figures}</p>}
          {step.payees.length > 0 && (
            <ul className="mt-1">
              {step.payees.map((p, i) => (
                <li key={`${p.name}|${i}`} className="flex items-baseline gap-3 py-1">
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
                  <span className="flex-none tabular-nums">{signed(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          {step.payments.length > 0 ? (
            <button
              type="button" aria-expanded={listed} className="flow-link tap"
              aria-label={`${listed ? 'Hide' : 'See'} payments for ${step.category}`}
              onClick={() => { if (!listed) track('INSIGHTS_PAYMENTS_OPENED'); setListed(!listed); }}
            >
              {listed ? 'Hide payments' : 'See payments'}
            </button>
          ) : <p className="py-1 text-[#B5B2A9]">{`No payments in ${monthName(month)}.`}</p>}
          {listed && <Payments step={step} month={month} />}
        </div>
      )}
    </li>
  );
}

/** From the usual month to this one, one category at a time. The changes and the last total always add up. */
export function StepBars({ comparison, month, track }: { comparison: InsightsComparison; month: string; track: TrackInsights }) {
  const { steps, everythingElse, difference, averageLabel } = comparison;
  const bars = stairs([...steps.map((s) => s.change), everythingElse]);
  return (
    <div>
      <div className="flex justify-between gap-3 pb-1.5 text-[13px] text-[#B5B2A9]">
        <span>{averageLabel}</span>
        <h3>What moved it</h3>
      </div>
      <ul>
        {steps.map((step, i) => (
          <Step key={step.categoryId ?? step.category} step={step} stair={bars[i]} month={month} track={track} />
        ))}
        {Math.round(everythingElse) !== 0 && (
          <li className="border-t border-white/[0.13] pb-3 pt-[11px]">
            <span className="flex items-center gap-2 pr-6 text-[15px]">
              <span className="min-w-0 flex-1 font-medium">Everything else</span>
              <span className={`step-amount ${tone(everythingElse)}`}>{signed(everythingElse)}</span>
            </span>
            <Bar change={everythingElse} stair={bars[steps.length]} />
          </li>
        )}
      </ul>
      <p className="flex justify-between gap-3 border-t border-white/[0.13] pb-1.5 pr-6 pt-3 text-[15px] font-semibold">
        <span>{monthName(month)}</span>
        <span className="tabular-nums">{signed(difference)}</span>
      </p>
    </div>
  );
}
