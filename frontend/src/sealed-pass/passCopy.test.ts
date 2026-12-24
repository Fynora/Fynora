import { describe, expect, it } from 'vitest';
import { dayAndMonth, formatPassCode, passLink, passMessage, periodText, questionText, whatsAppLink } from './passCopy';

describe('sealed pass copy', () => {
  it('has the three approved questions', () => {
    expect(questionText('SMALL_PAYMENTS')).toBe('How much do small payments add up to?');
    expect(questionText('WHERE_IT_WENT')).toBe('Where did most of the money go?');
    expect(questionText('EATING_OUT')).toBe('What did eating out really cost?');
  });

  it('keeps the code in the query, so every pass shares one preview page', () => {
    expect(passLink('https://app.fynora.net/', 'K7MPXRT4WD')).toBe('https://app.fynora.net/pass?c=K7MPXRT4WD');
  });

  it("writes the approved message, with the friend's name only when one was typed", () => {
    const link = 'https://app.fynora.net/pass?c=K7MPXRT4WD';
    expect(passMessage('  Rohan ', link)).toBe(
      "Hey Rohan, I use Fynora to see where my money goes. I've sent you a question about yours. "
      + "You'll need a bank statement to see the answer. Only you see it. No bank login.\n\n" + link);
    expect(passMessage('   ', link).startsWith('Hey, I use Fynora')).toBe(true);
  });

  it('gives WhatsApp the whole message, whatever is in the name', () => {
    const text = passMessage('A & B #1?', 'https://x.test/pass?c=K7MPXRT4WD');
    const url = new URL(whatsAppLink(text));
    expect(url.origin + url.pathname).toBe('https://wa.me/');
    expect(url.searchParams.get('text')).toBe(text);
  });

  it('says days without a year, and a code in two halves', () => {
    expect(dayAndMonth('2027-01-23')).toBe('23 January');
    expect(formatPassCode('K7MPXRT4WD')).toBe('K7MPX RT4WD');
  });

  it('writes the dates a statement covers', () => {
    expect(periodText('2026-11-01', '2026-11-30')).toBe('1 to 30 November 2026');
    expect(periodText('2026-10-15', '2026-11-14')).toBe('15 October to 14 November 2026');
    expect(periodText('2026-12-15', '2027-01-14')).toBe('15 December 2026 to 14 January 2027');
    expect(periodText('2026-11-05', '2026-11-05')).toBe('5 November 2026');
    expect(periodText(null, null)).toBe('');
  });
});
