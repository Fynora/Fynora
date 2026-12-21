import { spokenStatementTitle, statementSubtitle, statementTitle, type NamedStatement } from '../lib/statementName';

/**
 * A statement's Fynora name on two lines. A long name is cut with "…" on screen; hovering shows
 * it in full and a screen reader hears all of it, with "••1234" spoken as "ending 1234".
 */
export function StatementName({
  statement, titleClassName = 'text-sm font-medium text-ink truncate', subtitleClassName = 'text-xs text-muted truncate',
  showSubtitle = true,
}: {
  statement: NamedStatement;
  titleClassName?: string;
  subtitleClassName?: string;
  /** False where the line below already gives the dates. */
  showSubtitle?: boolean;
}) {
  const title = statementTitle(statement);
  const subtitle = showSubtitle ? statementSubtitle(statement) : null;
  const spoken = spokenStatementTitle(title);
  return (
    <>
      <p className={titleClassName} title={title}>
        {spoken === title ? title : (
          <>
            <span aria-hidden="true">{title}</span>
            <span className="sr-only">{spoken}</span>
          </>
        )}
      </p>
      {subtitle && <p className={subtitleClassName}>{subtitle}</p>}
    </>
  );
}
