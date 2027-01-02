import { NOT_FOUND } from '../api/errorCodes';
import { refusalCode } from './accountForm';

const TXN_NOT_FOUND = 'TXN_002';

/** The server says this payment is not there. Another 404 can come from a server that is starting up. */
export const isGone = (e: unknown) => (
  (e as { response?: { status?: number } } | null)?.response?.status === 404 && [NOT_FOUND, TXN_NOT_FOUND].includes(refusalCode(e) ?? ''));
