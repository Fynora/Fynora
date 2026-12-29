import { useState, type Ref } from 'react';
import { GlassPanel } from '../../components/GlassPanel';
import { BANK_STEPS, GENERAL_STEPS, stepsForBank, type DownloadSteps } from '../../lib/statementSteps';
import type { Account } from '../../types';

const ANOTHER = 'Another bank';
interface Group { title: string; steps: DownloadSteps[] }

const KINDS = [['SAVINGS', 'Bank account'], ['CREDIT_CARD', 'Credit card']] as const;

/** The person's own banks, or every bank with steps when they have none yet. */
function banksFor(accounts: Account[]): Map<string, Group[]> {
  const own = [...new Set(accounts.map((a) => a.bank?.officialName).filter((name): name is string => !!name))];
  const names = own.length > 0 ? own : [...new Set(BANK_STEPS.filter((b) => b.steps.length > 0).map((b) => b.bankName))];
  const groups = (name: string) => KINDS
    .filter(([type]) => (own.length > 0
      ? accounts.some((a) => a.bank?.officialName === name && a.accountType === type)
      : stepsForBank(name, type) !== GENERAL_STEPS))
    .map(([type, title]) => ({ title, steps: stepsForBank(name, type) }));
  return new Map(names.map((name) => [name, groups(name)]));
}

/** "Get your statement from your bank": where to download it, for the banks this person uses. */
export function BankSteps({ accounts, forAccount = null, headingRef }: {
  accounts: Account[];
  /** Open on this account's bank. */
  forAccount?: Account | null;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const banks = banksFor(accounts);
  const names = [...banks.keys()];
  const [picked, setPicked] = useState<string | null>(null);
  const asked = forAccount?.bank?.officialName;
  const chosen = picked ?? (asked && banks.has(asked) ? asked : names[0] ?? ANOTHER);
  const found = banks.get(chosen) ?? [];
  const general = found.length === 0 || found.every((g) => g.steps === GENERAL_STEPS);
  const groups = general ? [{ title: '', steps: GENERAL_STEPS }] : found;
  const titled = groups.length > 1 || (!general && accounts.length === 0);

  return (
    <GlassPanel aria-labelledby="get-statement">
      <h2 id="get-statement" ref={headingRef} tabIndex={-1} className="font-display text-base font-semibold text-ink outline-none">
        Get your statement from your bank
      </h2>
      <div role="group" aria-label="Your bank" className="flex flex-wrap gap-2 my-3">
        {[...names, ANOTHER].map((name) => (
          <button key={name} type="button" className="ask-pill" aria-pressed={name === chosen} onClick={() => setPicked(name)}>{name}</button>
        ))}
      </div>
      {groups.map((g) => (
        <div key={g.title}>
          {titled && <h3 className="mt-4 text-sm font-semibold text-ink">{g.title}</h3>}
          {g.steps.map((s) => (
            <div key={s.heading} className="mt-3 text-sm text-ink">
              <p className="font-semibold">{s.heading}</p>
              <ol className="mt-1.5 pl-5 list-decimal space-y-1 max-w-[66ch]">{s.steps.map((step) => <li key={step}>{step}</li>)}</ol>
            </div>
          ))}
        </div>
      ))}
      <p className="mt-3 text-[13px] text-muted">Then come back and choose the file here.</p>
    </GlassPanel>
  );
}
