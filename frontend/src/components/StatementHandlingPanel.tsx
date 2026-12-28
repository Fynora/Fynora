import { Link } from 'react-router-dom';

/**
 * "What happens to my statement?" -- Gate 2b, spec §5.2 (approved copy, verbatim). One of the
 * closed questions under the file picker (pages/import/UploadBelow.tsx). Every line is a claim about production, checked against the code before it
 * shipped:
 *   1. read by Fynora's own rules, not AI services: the import path (Privacy, "Uploaded Statements").
 *   2. the original is kept, downloadable and re-readable: R2 statement storage (STATEMENT_STORAGE_PROVIDER
 *      is r2 in production) and Statement History's download and re-import.
 *   3. nothing is saved before confirm: rows are staged in an import session and written only on
 *      confirm (ImportSessionService.claimForConfirmation).
 *   4. staff open an original only with a written reason, audited, and the customer is told:
 *      OriginalStatementViewService (AdminOriginalViewIT covers both held paths).
 *   5. deleted file gone 90 days later: StatementStorageSweepService, retention-days 90 from deleted_at.
 *   6. a PDF password is saved only with consent, encrypted: StatementPasswordService.
 * The mobile twin (mobile/src/components/StatementHandlingPanel.tsx) carries the same lines.
 */
const LINES: { lead: string; rest: string }[] = [
  { lead: 'Fynora reads it with its own rules.', rest: 'The file is never sent to AI services.' },
  {
    lead: 'The original file is kept in your account,',
    rest: 'so you can download it or have it read again later.',
  },
  { lead: 'You check every transaction before any is added.', rest: 'If you cancel, none are added.' },
  {
    lead: "If Fynora can't read or check your statement,",
    rest: "our team may open it to fix the problem. This includes when it can't confirm the amounts, or whether money came in or went out. Every opening needs a written reason, is logged, and you are told.",
  },
  {
    lead: 'You can delete a statement any time',
    rest: 'from Statement History. Its file is deleted from our storage 90 days later.',
  },
  { lead: 'A PDF password is saved only if you choose,', rest: 'and is stored encrypted.' },
];

export function StatementHandlingLines() {
  return (
    <ul data-testid="statement-handling-list" className="space-y-2 text-sm text-muted list-disc pl-5">
      {LINES.map((line) => (
        <li key={line.lead}>
          <strong className="text-ink">{line.lead}</strong> {line.rest}
        </li>
      ))}
      <li className="list-none -ml-5">
        <Link to="/privacy#uploaded-statements" className="text-primary hover:underline">
          Read the full privacy policy
        </Link>
      </li>
    </ul>
  );
}
