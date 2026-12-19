/**
 * A short code that tells the accounts of one browser apart, for values that stay after sign-out.
 * Those must not hold the email address itself: the Cookie Policy says it is removed at sign-out.
 * FNV-1a, 32 bits. Not a secret: it is worked out from the email, and the policy says so.
 */
export function accountCode(email: string | null): string {
  let hash = 0x811c9dc5;
  for (const char of (email ?? '').toLowerCase()) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  return (hash >>> 0).toString(36);
}

export const FYN_SEEN_PREFIX = 'finora_fyn_seen_';

/** Per account, so one person opening Fyn on a shared computer does not hide its dot for another. */
export function fynSeenKey(email: string | null): string {
  return FYN_SEEN_PREFIX + (email ? accountCode(email) : 'anonymous');
}
