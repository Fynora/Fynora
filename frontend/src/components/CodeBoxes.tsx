import type { Ref } from 'react';

export const CODE_LENGTH = 6;

interface CodeBoxesProps {
  value: string;
  /** Digits only, never more than six. */
  onChange: (value: string) => void;
  /** `waiting`: no code sent yet. `checking`: being confirmed. `wrong`: refused, shown in red.
   *  `done`: accepted, and out of sight because EntryOpening draws them from here on. */
  state: 'idle' | 'waiting' | 'checking' | 'wrong' | 'done';
  /** The next digit replaces what is there instead of adding to it. */
  startsOver?: boolean;
  readOnly?: boolean;
  describedBy?: string;
  inputRef?: Ref<HTMLInputElement>;
  boxesRef?: Ref<HTMLDivElement>;
}

/**
 * A six-digit code as six boxes. There is one real field, laid invisibly over them, so a phone can
 * offer the code from the text, paste works, and a screen reader meets one field and not six.
 */
export function CodeBoxes({ value, onChange, state, startsOver = false, readOnly = false, describedBy, inputRef, boxesRef }: CodeBoxesProps) {
  function change(raw: string) {
    let digits = raw.replace(/\D/g, '');
    if (startsOver && digits.length > value.length && digits.startsWith(value)) digits = digits.slice(value.length);
    onChange(digits.slice(0, CODE_LENGTH));
  }

  return (
    <div className="code-boxes" data-state={state}>
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => change(e.target.value)}
        // The boxes cannot show a cursor in the middle, so it stays at the end.
        onSelect={(e) => {
          const field = e.currentTarget;
          const end = field.value.length;
          if (field.selectionStart === field.selectionEnd && field.selectionStart !== end) field.setSelectionRange(end, end);
        }}
        aria-label="6-digit code"
        aria-describedby={describedBy}
        aria-invalid={state === 'wrong' || undefined}
        inputMode="numeric"
        autoComplete="one-time-code"
        disabled={state === 'waiting'}
        readOnly={readOnly || state === 'checking'}
      />
      <div ref={boxesRef} className="code-boxes-row" aria-hidden="true">
        {Array.from({ length: CODE_LENGTH }, (_, n) => (
          <i key={n} data-next={n === Math.min(value.length, CODE_LENGTH - 1) || undefined}>{value[n]}</i>
        ))}
      </div>
    </div>
  );
}
