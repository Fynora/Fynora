import { forgetPendingPhoneCode } from './pendingPhoneCode';
import { forgetReadNotifications } from './readNotifications';
import { safeStorage } from './safeStorage';

/** The email of a new sign-up who has not yet been offered the referral code step. */
export const REFERRAL_PROMPT_KEY = 'finora_referral_prompt_for';

/**
 * Removes everything in this browser that names the signed-in person. One list for every way a
 * session ends (signing out, being signed out, a session that ran out while the site was closed):
 * the Cookie Policy says these values go when it does, and separate lists had drifted apart.
 */
export function forgetAccountValues(): void {
  safeStorage.removeItem('finora_email');
  safeStorage.removeItem('finora_name');
  safeStorage.removeItem('finora_phone_verified');
  safeStorage.removeItem('finora_onboarding_completed');
  safeStorage.removeItem(REFERRAL_PROMPT_KEY);
  forgetPendingPhoneCode();
  forgetReadNotifications();
}
