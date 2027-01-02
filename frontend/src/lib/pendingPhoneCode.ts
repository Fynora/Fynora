import { maskPhone } from './maskPhone';

const KEY = 'finora_phone_code';

/** How long a reload goes on with the code already sent. After this it asks for a new one. */
export const PENDING_CODE_MS = 5 * 60_000;

interface PendingCode { verificationId: string; phone: string; sentAt: number }

/**
 * Remembers the code just texted to `phoneNumber`, for this tab only. Opening the verify page sends
 * a text, and a second text stops the code in the first, so a reload while waiting for it made a
 * correct code wrong. The reference is useless without the code itself.
 */
export function rememberPhoneCode(verificationId: string, phoneNumber: string): void {
  const value: PendingCode = { verificationId, phone: maskPhone(phoneNumber), sentAt: Date.now() };
  try { sessionStorage.setItem(KEY, JSON.stringify(value)); } catch { /* A reload sends a new code, as it always did. */ }
}

/** The code sent to this number in the last five minutes, if there is one. */
export function pendingPhoneCode(phoneNumber: string): { verificationId: string; sentAt: number } | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<PendingCode> | null;
    if (!value || typeof value.verificationId !== 'string' || typeof value.sentAt !== 'number') return null;
    const age = Date.now() - value.sentAt;
    if (value.phone !== maskPhone(phoneNumber) || age < 0 || age >= PENDING_CODE_MS) return null;
    return { verificationId: value.verificationId, sentAt: value.sentAt };
  } catch {
    return null;
  }
}

export function forgetPendingPhoneCode(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* Nothing was stored. */ }
}
