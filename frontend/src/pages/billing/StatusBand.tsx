import type { ReactNode } from 'react';
import type { BillingStatus, Period } from './billingStatus';

/** The dark band at the top of Billing: one sentence, a line of detail, and what can be done about it. */
export function StatusBand({ status, children }: { status: BillingStatus; children?: ReactNode }) {
  const { situation, say, sub, period, facts } = status;
  // Said aloud as it changes: these two replace each other, or give way to the plan, by themselves.
  const live = situation === 'activating' || situation === 'slow';
  return (
    <section aria-label="Your plan" data-testid="billing-status" data-situation={situation} className="flow-hero">
      <div role={live ? 'status' : undefined}>
        <p className="flow-sentence">{say}</p>
        <p className="mt-2.5 text-sm md:text-base text-[#B5B2A9] max-w-[68ch] text-pretty">{sub}</p>
      </div>
      {children && <div className="flex flex-wrap gap-2.5 mt-5">{children}</div>}
      {period && <PeriodLine period={period} />}
      {facts.length > 0 && (
        <dl className="flex flex-wrap gap-x-12 gap-y-3.5 mt-6 pt-4 border-t border-[#ffffff26] text-sm">
          {facts.map((f) => (
            <div key={f.note} className="flex flex-col-reverse">
              <dt className="text-[#B5B2A9]">{f.note}</dt>
              <dd className={`font-semibold ${f.warn ? 'text-[#fbbf24]' : 'text-[#F4F1EC]'}`}>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function PeriodLine({ period: p }: { period: Period }) {
  const edge = p.percent < 15 ? 'is-early' : p.percent > 85 ? 'is-late' : '';
  return (
    <div data-testid="billing-period" className="billing-period">
      <span className={`billing-today ${edge}`} style={{ left: `${p.percent}%` }}>Today, {p.today}</span>
      <div className="billing-track" aria-hidden="true"><i style={{ width: `${p.percent}%` }} /></div>
      <div className="flex justify-between gap-5 mt-3.5 text-sm text-[#B5B2A9]">
        <div>
          <p className="font-semibold text-[#F4F1EC]">{p.start}</p>
          <p>{p.startNote}</p>
        </div>
        <div className="text-right">
          <p className="font-semibold text-[#F4F1EC]">{p.end}</p>
          <p>{p.endNote}</p>
        </div>
      </div>
    </div>
  );
}

/** A button on the band. `quiet` is the outlined one beside a main action. */
export function BandButton({ quiet = false, busy = false, disabled, onClick, children }: {
  quiet?: boolean; busy?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode;
}) {
  return (
    <button
      type="button" onClick={onClick} disabled={disabled || busy} aria-busy={busy || undefined}
      className={`flow-button billing-action ${quiet ? 'billing-quiet' : ''}`}
    >
      {children}
    </button>
  );
}
