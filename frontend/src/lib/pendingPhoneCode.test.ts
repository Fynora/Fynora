import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAccountValues } from './accountStorage';
import { PENDING_CODE_MS, forgetPendingPhoneCode, pendingNumberChange, pendingPhoneCode, rememberPhoneCode } from './pendingPhoneCode';

const NUMBER = '+919876543705'; // synthetic-ok

describe('the code already sent', () => {
  beforeEach(() => { sessionStorage.clear(); vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('is found again for the same number, and never stores the whole number', () => {
    rememberPhoneCode('ref-1', NUMBER);
    expect(pendingPhoneCode(NUMBER)).toEqual({ verificationId: 'ref-1', sentAt: 1_000_000 });
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('9876543');
  });

  it('is not used for another number', () => {
    rememberPhoneCode('ref-1', NUMBER);
    expect(pendingPhoneCode('+919888888888')).toBeNull(); // synthetic-ok
  });

  it('keeps a code for a changed number apart from one for the number on the account', () => {
    rememberPhoneCode('ref-1', NUMBER);
    expect(pendingNumberChange()).toBeNull();
    rememberPhoneCode('ref-2', NUMBER, 'change-1');
    expect(pendingPhoneCode(NUMBER)).toBeNull();
    expect(pendingNumberChange()).toEqual({ verificationId: 'ref-2', sentAt: 1_000_000, maskedPhone: '+•••••••••705', changeSessionId: 'change-1' });
    vi.setSystemTime(1_000_000 + PENDING_CODE_MS);
    expect(pendingNumberChange()).toBeNull();
  });

  it('is used up to five minutes, and not at five minutes', () => {
    rememberPhoneCode('ref-1', NUMBER);
    vi.setSystemTime(1_000_000 + PENDING_CODE_MS - 1);
    expect(pendingPhoneCode(NUMBER)).not.toBeNull();
    vi.setSystemTime(1_000_000 + PENDING_CODE_MS);
    expect(pendingPhoneCode(NUMBER)).toBeNull();
  });

  it('is not used when the clock has been set back', () => {
    rememberPhoneCode('ref-1', NUMBER);
    vi.setSystemTime(900_000);
    expect(pendingPhoneCode(NUMBER)).toBeNull();
  });

  it('goes on request and with the rest of the account on sign-out', () => {
    rememberPhoneCode('ref-1', NUMBER);
    forgetPendingPhoneCode();
    expect(pendingPhoneCode(NUMBER)).toBeNull();
    rememberPhoneCode('ref-1', NUMBER);
    forgetAccountValues();
    expect(sessionStorage).toHaveLength(0);
  });

  it.each(['not json', '5', '{}', '{"verificationId":1}'])('ignores a damaged value: %s', (raw) => {
    sessionStorage.setItem('finora_phone_code', raw);
    expect(pendingPhoneCode(NUMBER)).toBeNull();
  });

  it('carries on without storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => { rememberPhoneCode('ref-1', NUMBER); forgetPendingPhoneCode(); }).not.toThrow();
    expect(pendingPhoneCode(NUMBER)).toBeNull();
  });
});
