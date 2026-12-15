import type { ReportData, WhoAmount } from '../../api/endpoints';
import { FinoraCard, SectionHeader } from '../../design-system';
import { fmt } from './reportFormat';

/** The parts in the order the server sends them, each with its label and theme colour. */
const PARTS: { type: string; label: string; swatch: string }[] = [
  { type: 'PERSON', label: 'People', swatch: 'bg-accent-purple' },
  { type: 'BUSINESS', label: 'Shops', swatch: 'bg-accent-teal' },
  { type: 'FINANCIAL_INSTITUTION', label: 'Banks', swatch: 'bg-accent-orange' },
  { type: 'GOVERNMENT', label: 'Government', swatch: 'bg-accent-blue' },
  { type: 'UNKNOWN', label: 'Not sure', swatch: 'bg-border' },
];

/** At or above this share of the month's money, "Not sure" turns the card into a next step. */
const MOSTLY_UNKNOWN = 0.5;

interface Part { type: string; label: string; swatch: string; amount: number; share: number }

/** The server's parts in display order; a type this build does not know is counted as Not sure. */
function partsOf(whoYouPaid: WhoAmount[]): { parts: Part[]; total: number } {
  const known = new Set(PARTS.map((p) => p.type));
  const amounts = new Map<string, number>();
  for (const w of whoYouPaid) {
    const type = known.has(w.type) ? w.type : 'UNKNOWN';
    amounts.set(type, (amounts.get(type) ?? 0) + w.amount);
  }
  const total = [...amounts.values()].reduce((a, b) => a + b, 0);
  const parts = PARTS
    .filter((p) => (amounts.get(p.type) ?? 0) > 0)
    .map((p) => {
      const amount = amounts.get(p.type) ?? 0;
      return { ...p, amount, share: total > 0 ? amount / total : 0 };
    });
  return { parts, total };
}

function pct(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/**
 * "Who you paid" (who-is-this design, section 9.1): the month's money out split by who got it, under
 * the category card. One split bar, not a second list of bars, so the two cards never read as the
 * same data twice. "Not sure" stays in the bar so the total matches the category card, and is what
 * "Tell us who" shrinks.
 */
export function WhoYouPaid({ report, onTellUsWho }: { report: ReportData; onTellUsWho: () => void }) {
  const { parts, total } = partsOf(report.whoYouPaid ?? []);
  if (total <= 0) return null;
  const unknownPayees = report.unknownPayees ?? 0;
  const notSure = parts.find((p) => p.type === 'UNKNOWN')?.share ?? 0;
  const mostlyUnknown = notSure >= MOSTLY_UNKNOWN;
  const payees = (n: number) => `${n} ${n === 1 ? 'payee' : 'payees'}`;

  return (
    <FinoraCard>
      <div className="flex items-baseline justify-between gap-3">
        <SectionHeader title="Who you paid" />
        <p className="text-xs text-muted tabular-nums">{fmt(total)} out</p>
      </div>
      <div role="img" aria-label={parts.map((p) => `${p.label} ${pct(p.share)}`).join(', ')}
        className="mt-3 mb-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
        {parts.map((p) => (
          <div key={p.type} className={p.swatch} style={{ width: `${p.share * 100}%` }} />
        ))}
      </div>
      {mostlyUnknown ? (
        <div className="space-y-1">
          <p className="text-sm text-ink">Fynora can't tell yet who got most of this month's money.</p>
          {unknownPayees > 0 && (
            <>
              <p className="text-xs text-muted">{payees(unknownPayees)} you pay often aren't known yet. You can tell us who they are.</p>
              <button type="button" onClick={onTellUsWho}
                className="mt-2 rounded-lg border border-border px-3 py-2 text-sm text-ink hover:bg-black/5">
                Tell us who they are
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <ul aria-label="Who you paid" className="space-y-1.5">
            {parts.map((p) => (
              <li key={p.type} className="grid grid-cols-[10px_1fr_auto_2.5rem] items-center gap-2.5 text-sm">
                <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-sm ${p.swatch}`} />
                <span className={p.type === 'UNKNOWN' ? 'text-muted' : 'text-ink'}>{p.label}</span>
                <span className={`text-right tabular-nums ${p.type === 'UNKNOWN' ? 'text-muted' : 'text-ink'}`}>{fmt(p.amount)}</span>
                <span className="text-right text-xs tabular-nums text-muted">{pct(p.share)}</span>
              </li>
            ))}
          </ul>
          {unknownPayees > 0 && (
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
              <span className="text-xs text-muted">{payees(unknownPayees)} not known yet</span>
              <button type="button" onClick={onTellUsWho}
                className="rounded-lg border border-border px-3 py-1.5 text-xs text-ink hover:bg-black/5">
                Tell us who
              </button>
            </div>
          )}
        </>
      )}
    </FinoraCard>
  );
}
