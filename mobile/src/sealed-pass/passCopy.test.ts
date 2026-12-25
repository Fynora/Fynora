import { dayAndMonth, passLink, passMessage, periodText, questionText, readPassCode, whatsAppUrl } from './passCopy';

describe('the pass wording', () => {
  it('asks the same three questions as the web', () => {
    expect(questionText('SMALL_PAYMENTS')).toBe('How much do small payments add up to?');
    expect(questionText('WHERE_IT_WENT')).toBe('Where did most of the money go?');
    expect(questionText('EATING_OUT')).toBe('What did eating out really cost?');
  });

  it('puts the name in the message only when there is one', () => {
    const link = passLink('K7MPXRT4WD');
    expect(link).toBe('https://app.fynora.net/pass?c=K7MPXRT4WD');
    expect(passMessage(' Rohan ', link)).toBe(
      "Hey Rohan, I use Fynora to see where my money goes. I've sent you a question about yours. "
      + `You'll need a bank statement to see the answer. Only you see it. No bank login.\n\n${link}`,
    );
    expect(passMessage('  ', link)).toMatch(/^Hey, I use Fynora/);
  });

  it('keeps every character of the message in the WhatsApp link', () => {
    const text = passMessage('A & B', passLink('K7MPXRT4WD'));
    expect(decodeURIComponent(whatsAppUrl(text).replace('whatsapp://send?text=', ''))).toBe(text);
  });

  it('reads a code however it was typed, and nothing else', () => {
    expect(readPassCode('k7mpx-rt4 wd')).toBe('K7MPXRT4WD');
    for (const bad of [undefined, '', 'K7MPXRT4W', 'K7MPXRT4WDD', 'K7MPXRT4W0', '../etc/pass']) expect(readPassCode(bad)).toBeNull();
  });

  it('says days and periods in full', () => {
    expect(dayAndMonth('2027-01-23')).toBe('23 January');
    expect(dayAndMonth('2026-09-05')).toBe('5 September');
    expect(dayAndMonth(null)).toBe('');
    expect(periodText('2026-11-01', '2026-11-30')).toBe('1 to 30 November 2026');
    expect(periodText('2026-10-05', '2026-11-04')).toBe('5 October to 4 November 2026');
    expect(periodText('2026-12-05', '2027-01-04')).toBe('5 December 2026 to 4 January 2027');
    expect(periodText('2026-12-05', '2026-12-05')).toBe('5 December 2026');
    expect(periodText(null, null)).toBe('');
  });
});
