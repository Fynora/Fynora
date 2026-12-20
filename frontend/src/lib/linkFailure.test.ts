import { describe, expect, it } from 'vitest';
import { isTemporaryFailure, linkFailureMessage } from './linkFailure';

const answer = (status: number, message?: string) => ({ response: { status, data: { message } } });

describe('link failures', () => {
  it.each([
    ['no answer at all', new Error('Network Error'), true],
    ['too many attempts', answer(429), true],
    ['a server error', answer(500), true],
    ['a gateway error', answer(503), true],
    ['a refused link', answer(400), false],
    ['a link that needs a sign-in', answer(403), false],
  ])('%s: worth another try is %s', (_name, err, expected) => {
    expect(isTemporaryFailure(err)).toBe(expected);
  });

  it('prefers the reason the server gave', () => {
    expect(linkFailureMessage(answer(400, 'This link was replaced.'))).toBe('This link was replaced.');
  });

  it('blames the link only when the server refused it', () => {
    expect(linkFailureMessage(answer(400))).toMatch(/isn't valid or has expired/);
    expect(linkFailureMessage(new Error('Network Error'))).toMatch(/couldn't reach Fynora/);
    expect(linkFailureMessage(answer(503))).toMatch(/try again/i);
    expect(linkFailureMessage(answer(503))).not.toMatch(/expired/);
  });
});
