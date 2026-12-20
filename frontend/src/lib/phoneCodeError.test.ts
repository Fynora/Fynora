import { describe, it, expect } from 'vitest';
import { friendlyCodeError } from './phoneCodeError';

describe('friendlyCodeError', () => {
  it.each([
    ['auth/invalid-verification-code', /code is incorrect/],
    ['auth/code-expired', /code has expired/],
    ['auth/too-many-requests', /Too many attempts/],
    ['auth/network-request-failed', /Check your connection/],
    ['ERR_NETWORK', /Check your connection/],
    ['ECONNABORTED', /Check your connection/],
    ['auth/internal-error', /couldn't verify the code/],
  ])('%s', (code, message) => {
    expect(friendlyCodeError({ code })).toMatch(message);
  });

  it('falls back for an error that carries no code', () => {
    expect(friendlyCodeError(new Error('x'))).toMatch(/couldn't verify the code/);
    expect(friendlyCodeError(undefined)).toMatch(/couldn't verify the code/);
  });
});
