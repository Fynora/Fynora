import { Link } from 'react-router-dom';
import { trackNavigation } from '../../lib/trackNavigation';

/** The hero before the first statement: an outline of the bar, and the one thing to do. */
export function NoStatements() {
  return (
    <section aria-label="Money flow" className="flow-hero">
      <p className="flow-sentence">Import a statement to see where your money goes.</p>
      <div aria-hidden="true" className="flow-outline" />
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <Link to="/app/import" onClick={() => trackNavigation('import-statement', 'contextual')} className="flow-button inline-flex items-center">
          Import statement
        </Link>
        <p className="text-sm text-[#B5B2A9]">A PDF or CSV from your bank. One month is enough to start.</p>
      </div>
    </section>
  );
}
