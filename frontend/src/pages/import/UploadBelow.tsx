import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import type { ImportJobProgress } from '../../api/endpoints';
import { BankLogo } from '../../components/BankLogo';
import { GlassPanel } from '../../components/GlassPanel';
import { StatementHandlingLines } from '../../components/StatementHandlingPanel';
import { StatementName } from '../../components/StatementName';
import { isHeld } from '../../lib/importJob';
import { statementTitle } from '../../lib/statementName';
import { GENERAL_STEPS } from '../../lib/statementSteps';
import { trackNavigation } from '../../lib/trackNavigation';
import type { AccountStatementGroup } from '../../types';
import { formatDate } from '../../utils/date';
import { payments } from './importText';

function Question({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="glass-panel">
      <summary>{title}<ChevronDown size={18} aria-hidden="true" className="flex-shrink-0 text-muted" /></summary>
      <div className="text-sm text-muted">{children}</div>
    </details>
  );
}

/** Under the upload card: statements with our team, three closed questions, and the last three added. */
export function UploadBelow({ groups, jobs, shownJob, first }: {
  groups: AccountStatementGroup[];
  jobs: ImportJobProgress[];
  /** The one the card above is already about. */
  shownJob: string | null;
  /** Nothing was ever added: how to get a statement is asked in the card itself. */
  first: boolean;
}) {
  const held = jobs.filter((j) => isHeld(j) && j.jobId !== shownJob).length;
  const recent = groups.filter((g) => !g.deleted)
    .flatMap((group) => group.statements.map((statement) => ({ group, statement })))
    .sort((a, b) => b.statement.importedAt.localeCompare(a.statement.importedAt))
    .slice(0, 3);

  return (
    <>
      {held > 0 && (
        <GlassPanel aria-label="Being checked by our team" className="flex flex-wrap items-center justify-between gap-x-4 !py-2">
          <p className="text-sm text-ink">{held === 1 ? 'Our team is checking 1 statement by hand.' : `Our team is checking ${held} statements by hand.`}</p>
          <Link to="/app/statements" onClick={() => trackNavigation('statement-history', 'contextual')} className="dash-link min-h-[44px]">{held === 1 ? 'See it in Statement History' : 'See them in Statement History'}</Link>
        </GlassPanel>
      )}
      <div className="import-help">
        {!first && (
          <Question title="How do I get my statement?">
            <ol className="ml-4 list-decimal space-y-1">{GENERAL_STEPS.flatMap((g) => g.steps).map((s) => <li key={s}>{s}</li>)}</ol>
          </Question>
        )}
        <Question title="Which files work?">
          <ul className="space-y-2">
            <li><strong className="text-ink">PDF</strong> from your bank, where you can select the text. Locked PDFs work too.</li>
            <li><strong className="text-ink">CSV</strong> downloaded from your bank.</li>
            <li>Photos, screenshots and scans don't work. Files can be up to 10 MB.</li>
          </ul>
        </Question>
        <Question title="What happens to my statement?"><StatementHandlingLines /></Question>
      </div>
      {recent.length > 0 && (
        <GlassPanel aria-labelledby="recently-added">
          <div className="flex items-center justify-between gap-3">
            <h2 id="recently-added" className="font-display text-base font-semibold text-ink">Recently added</h2>
            <Link to="/app/statements" onClick={() => trackNavigation('statement-history', 'contextual')} className="dash-link min-h-[44px]">See all</Link>
          </div>
          <ul>
            {recent.map(({ group, statement }) => (
              <li key={statement.id} className="flex items-center gap-3.5 border-t border-ink/10 py-2 first:border-0">
                <BankLogo bank={group.bank} size={34} />
                <div className="min-w-0 flex-1"><StatementName statement={statement} titleClassName="text-sm font-semibold text-ink truncate" /></div>
                <p className="hidden flex-1 text-[13px] text-muted sm:block">Added {formatDate(statement.importedAt, { day: 'numeric', month: 'long' })}</p>
                <p className="hidden w-28 text-[13px] tabular-nums text-muted sm:block">{payments(statement.transactionsImported)}</p>
                <Link
                  to={`/app/statements?statement=${statement.id}`} onClick={() => trackNavigation('statement-history', 'contextual')} aria-label={`Open ${statementTitle(statement)}`}
                  className="dash-link min-h-[44px]"
                >
                  Open
                </Link>
              </li>
            ))}
          </ul>
        </GlassPanel>
      )}
    </>
  );
}
