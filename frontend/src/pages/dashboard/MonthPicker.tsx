import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { monthLabelLong } from '../reportSections/reportFormat';

/**
 * The page's title, and the list it opens. Newest month first. `quiet` is a smaller one beside a page's own title. Arrow keys, Home and End move, Enter or Space
 * chooses, and Escape closes; both give focus back to the title.
 */
export function MonthPicker({ months, month, onChange, quiet = false }: {
  months: string[]; month: string; onChange: (month: string) => void; quiet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const newestFirst = [...months].reverse();

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const title = quiet ? 'min-h-[44px] text-[15px] font-medium text-muted' : 'font-display text-[1.65rem] leading-tight font-semibold tracking-[-0.025em] text-ink';
  if (months.length < 2) return <span className={`${title}${quiet ? ' inline-flex items-center' : ''}`}>{monthLabelLong(month)}</span>;

  function choose(next: string) {
    setOpen(false);
    button.current?.focus();
    if (next !== month) onChange(next);
  }

  function onListKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
      return;
    }
    const options = [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: Math.min(at + 1, options.length - 1), ArrowUp: Math.max(at - 1, 0), Home: 0, End: options.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      options[to]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (at >= 0) choose(newestFirst[at]);
    }
  }

  return (
    <div ref={root} className="relative inline-block"
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button
        ref={button} type="button" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); } }}
        className={`${title} inline-flex items-center gap-2 rounded-lg text-left`}
      >
        {monthLabelLong(month)}
        <ChevronDown size={quiet ? 16 : 20} strokeWidth={1.8} aria-hidden="true" className="flex-shrink-0 text-muted" />
      </button>
      {open && (
        <ul
          ref={list} id={listId} role="listbox" aria-label="Month" onKeyDown={onListKey}
          className={`glass-menu absolute ${quiet ? 'right-0' : 'left-0'} top-full z-20 mt-2 max-h-80 w-64 overflow-y-auto rounded-xl p-1.5`}
        >
          {newestFirst.map((m) => (
            <li
              key={m} role="option" aria-selected={m === month} tabIndex={-1} onClick={() => choose(m)}
              className={`cursor-pointer rounded-lg px-2.5 py-2 text-sm font-medium text-ink hover:bg-ink/5 ${m === month ? 'bg-ink/5' : ''}`}
            >
              {monthLabelLong(m)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
