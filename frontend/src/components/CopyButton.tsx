import { useState } from 'react';

/** "Copy" beside a short text, with what happened said after it. `what` names it for a screen reader: "Copy IFSC". */
export function CopyButton({ text, what }: { text: string; what: string }) {
  const [said, setSaid] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setSaid('Copied');
    } catch {
      setSaid("Couldn't copy");
    }
  }
  return (
    <span className="ml-2 inline-flex items-center">
      <button type="button" aria-label={`Copy ${what}`} onClick={() => void copy()} className="dash-link">Copy</button>
      <span role="status" className={`text-[13px] text-muted${said && ' ml-2'}`}>{said}</span>
    </span>
  );
}
