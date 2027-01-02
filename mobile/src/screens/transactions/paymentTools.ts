import type { Transaction } from '../../types';
import type { Change } from './ChangeNote';

export type PaymentFace = 'details' | 'category' | 'scope' | 'look' | 'remove' | 'move' | 'edit' | 'transfer' | 'why' | 'correction';

/** Runs one change at a time and says so when it fails. True when it worked. `otherwise` is what to say, or finds it
 *  out. `code` names it in a report. `quiet` leaves out the haptic, for a step of a change that has its own. */
export type Run = (
  action: () => Promise<unknown>, otherwise: string | ((e: unknown) => Promise<string>), code: string, quiet?: boolean) => Promise<boolean>;

/** What the payment's sheet gives each of its faces. */
export interface PaymentTools {
  payment: Transaction;
  /** Something is being saved: nothing may be pressed. */
  busy: boolean;
  run: Run;
  /** Something was saved. `latest` is the payment after it, when the server sent it. */
  changed: (latest?: Transaction) => void;
  say: (change: Change) => void;
  go: (face: PaymentFace) => void;
  /** Back to the details, or out of a sheet that was opened on something else. */
  done: () => void;
  /** Closes the sheet and does this once it has gone. */
  leave: (then: () => void) => void;
}
