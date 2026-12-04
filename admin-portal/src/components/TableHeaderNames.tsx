/**
 * The column headers the reader found on an upload (backend V348), in reading order, each name
 * once across every table it located (the backend's DocumentContext keeps them that way). A header
 * no column hint recognises is marked: on a failed read, mostly unrecognised "headers" are the sign
 * the reader took the wrong row for the header. Header names only, never a cell value.
 */
export function TableHeaderNames({ names, unrecognised = [] }: { names: string[]; unrecognised?: string[] }) {
  if (names.length === 0) return null;
  const unknown = new Set(unrecognised);
  return (
    <ul aria-label="Column headers the reader found" className="flex flex-wrap gap-1">
      {names.map((name, i) => {
        const recognised = !unknown.has(name);
        return (
          <li
            key={`${i}-${name}`}
            className={`font-mono text-xs rounded px-1.5 py-0.5 border ${
              recognised ? 'border-border text-ink' : 'border-warning text-warning'}`}
            title={recognised ? 'A column the engine recognises' : 'No column hint recognises this name'}
          >
            {name}
            {!recognised && <span className="sr-only"> (not recognised)</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** "3 of 5 not recognised" -- the count that says whether the reader picked the right row. */
export function unrecognisedSummary(names: string[], unrecognised: string[] = []): string {
  if (names.length === 0) return '';
  const count = names.filter((n) => unrecognised.includes(n)).length;
  return count === 0 ? 'All recognised' : `${count} of ${names.length} not recognised`;
}
