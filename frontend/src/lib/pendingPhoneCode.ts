import { maskPhone } from './maskPhone';

const KEY = 'finora_phone_code';

/** How long a reload goes on with the code already sent. After this it asks for a new one. */
export const PENDING_CODE_MS = 5 * 60_000;

interface PendingCode {
  verificationId: string;
  phone: string;
  sentAt: number;
  /** Set when the code went to a number being added or changed: our server's reference for that. */
  changeSessionId?: string;
}

/**
 * Remembers the code just texted to `phoneNumber`, for this tab only. Opening the verify page sends
 * a text, and a second text stops the code in the first, so a reload while waiting for it made a
 * correct code wrong. Phones reload a tab by themselves while someone is in their messages. The
 * reference is useless without the code itself.
 */
export function rememberPhoneCode(verificationId: string, phoneNumber: string, changeSessionId?: string): void {
  const value: PendingCode = { verificationId, phone: maskPhone(phoneNumber), sentAt: Date.now(), changeSessionId };
  try { sessionStorage.setItem(KEY, JSON.stringify(value)); } catch { /* A reload sends a new code, as it always did. */ }
}

function read(): PendingCode | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<PendingCode> | null;
    if (!value || typeof value.verificationId !== 'string' || typeof value.sentAt !== 'number' || typeof value.phone !== 'string') return null;
    const age = Date.now() - value.sentAt;
    return age < 0 || age >= PENDING_CODE_MS ? null : value as PendingCode;
  } catch {
    return null;
  }
}

/** The code sent to the account's own number in the last five minutes, if there is one. */
export function pendingPhoneCode(phoneNumber: string): { verificationId: string; sentAt: number } | null {
  const value = read();
  if (!value || value.changeSessionId || value.phone !== maskPhone(phoneNumber)) return null;
  return { verificationId: value.verificationId, sentAt: value.sentAt };
}

/** The code sent to a number being added or changed in the last five minutes, if there is one. */
export function pendingNumberChange(): { verificationId: string; sentAt: number; maskedPhone: string; changeSessionId: string } | null {
  const value = read();
  if (!value || typeof value.changeSessionId !== 'string' || !value.changeSessionId) return null;
  return { verificationId: value.verificationId, sentAt: value.sentAt, maskedPhone: value.phone, changeSessionId: value.changeSessionId };
}

export function forgetPendingPhoneCode(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* Nothing was stored. */ }
}
