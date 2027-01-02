import { NOT_FOUND } from '../api/errorCodes';
import { refusalCode } from './accountForm';

const TXN_NOT_FOUND = 'TXN_002';

/** The server says this payment is not there. Another 404 can come from a server that is starting up. */
export const isGone = (e: unknown) => (
  (e as { response?: { status?: number } } | null)?.response?.status === 404 && [NOT_FOUND, TXN_NOT_FOUND].includes(refusalCode(e) ?? ''));

/** For a request about something else too, such as a person: its "not found" can be that one, so it is given as an
 *  ordinary failure and not taken as this payment being gone. */
export function notFoundElsewhere(e: unknown): never {
  throw isGone(e) ? new Error('not found') : e;
}
