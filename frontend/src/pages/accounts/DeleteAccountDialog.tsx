import { useRef, useState } from 'react';
import { accountsApi } from '../../api/endpoints';
import { NOT_FOUND } from '../../api/errorCodes';
import { AccountWindow, Problem } from '../../components/AccountWindow';
import { mayHaveGoneThrough, refusalCode, refusalText } from '../../lib/accountForm';
import { deleteLines } from '../../lib/accountWords';
import type { Account } from '../../types';

/** Asks before an account is deleted, saying only what is true for that account. */
export function DeleteAccountDialog({ account, hasOthers, onDeleted, onClose }: {
  account: Account;
  /** There are other accounts, so something in this one may be matched with them. */
  hasOthers: boolean;
  onDeleted: () => void;
  /** `unsure`: a try got no answer, so what it was to change may have changed. */
  onClose: (unsure?: boolean) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const unsure = useRef(false);
  const close = () => onClose(unsure.current);
  const lines = deleteLines(account, hasOthers);

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setProblem(null);
    try {
      await accountsApi.remove(account.id);
      onDeleted();
    } catch (e) {
      if (mayHaveGoneThrough(e)) unsure.current = true;
      // Already gone: deleted in another tab, or by a first try whose reply was lost.
      if (refusalCode(e) === NOT_FOUND) onDeleted();
      else setProblem(refusalText(e, "We couldn't delete this account. Please try again."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <AccountWindow alert describedBy="delete-account-says" title={`Delete ${account.name} from Fynora?`} busy={deleting} onClose={close}>
      <div id="delete-account-says" className="mt-2 grid gap-3 text-sm text-ink">
        <p>Nothing changes at your bank.</p>
        {lines.length > 0 && (
          <ul className="grid list-disc gap-2 pl-5 marker:text-muted">
            {lines.map((line) => <li key={line} className="[overflow-wrap:anywhere]">{line}</li>)}
          </ul>
        )}
        <p className="text-muted">This can't be undone.</p>
      </div>
      {problem && <Problem>{problem}</Problem>}
      <div className="mt-5 flex flex-wrap justify-end gap-2.5">
        <button type="button" onClick={close} disabled={deleting} className="cover-action !w-auto">Keep it</button>
        <button type="button" onClick={() => void remove()} disabled={deleting} className="cover-action is-danger !w-auto">Delete account</button>
      </div>
    </AccountWindow>
  );
}
