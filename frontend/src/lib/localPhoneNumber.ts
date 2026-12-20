/**
 * For fields that show "+91" beside the input and hold only the ten digits after it: register,
 * changing the number on the verify-phone page, and resetting a password.
 */
export const PHONE_PATTERN = /^[6-9][0-9]{9}$/;

/** What was typed, as digits only. */
export function sanitizeLocalPhoneNumber(raw: string): string {
  return raw.replace(/[^0-9]/g, '').slice(0, 10);
}

/**
 * What was pasted. Contact lists copy a number with its country code, and keeping the first ten
 * digits of that would make a different number that still looks valid.
 */
export function sanitizePastedPhoneNumber(raw: string): string {
  const digitsOnly = raw.replace(/[^0-9]/g, '');
  const local = digitsOnly.length > 10 && digitsOnly.startsWith('91') ? digitsOnly.slice(2) : digitsOnly;
  return local.slice(0, 10);
}
