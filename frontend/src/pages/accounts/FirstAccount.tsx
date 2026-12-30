import { UploadCloud } from 'lucide-react';

const STEPS = [
  ['Choose the file', 'Locked PDFs are fine. We ask for the password.'],
  ['Check what we read', 'The bank, the last four digits, the balance and each transaction.'],
  ['See it here', 'With the date its balance is from.'],
];

/** The page before there is any account. */
export function FirstAccount({ onImport, onByHand }: { onImport: () => void; onByHand: () => void }) {
  return (
    <section className="flow-hero cover-empty">
      <div>
        <h2 className="cover-title">Add your first account from a statement</h2>
        <p className="cover-line">Choose a PDF or CSV from your bank. We read what we can and ask you to check the rest.</p>
        <button type="button" onClick={onImport} className="flow-button mt-6 inline-flex items-center gap-2.5"><UploadCloud size={18} aria-hidden="true" />Import a statement</button>
        <p className="mt-2"><button type="button" onClick={onByHand} className="flow-link !min-h-[44px]">Add an account by hand</button></p>
      </div>
      <ol className="first-steps">
        {STEPS.map(([title, text]) => <li key={title}><b>{title}</b><span>{text}</span></li>)}
      </ol>
    </section>
  );
}
