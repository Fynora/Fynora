import type { PassQuestion } from '../api/endpoints';
import { fromLocalDateString } from '../lib/format';
import { linkToShare } from '../lib/webUrl';

/**
 * The words and links of the sealed pass, one place for every screen that shows them. The web app carries
 * the same questions and message (frontend/src/sealed-pass/passCopy.ts); keep the two in step.
 */
const QUESTIONS: Record<PassQuestion, string> = {
  SMALL_PAYMENTS: 'How much do small payments add up to?',
  WHERE_IT_WENT: 'Where did most of the money go?',
  EATING_OUT: 'What did eating out really cost?',
};

export const PASS_QUESTIONS = Object.keys(QUESTIONS) as PassQuestion[];

export function questionText(question: PassQuestion): string {
  return QUESTIONS[question];
}

export const WHAT_FYNORA_IS = 'Fynora reads your bank statement and shows where your money went. No bank login.';

/** The code from a link, however it was typed; null when it cannot be one, so nothing else in a link ever
 *  reaches the server. Same alphabet as the backend's SealedPassCodes. */
export function readPassCode(typed: string | null | undefined): string | null {
  const code = (typed ?? '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-HJ-KM-NP-Z2-9]{10}$/.test(code) ? code : null;
}

export function passLink(code: string): string {
  return linkToShare(`/pass?c=${encodeURIComponent(code)}`);
}

/** The friend's name is only ever used here, on the sender's own phone. */
export function passMessage(friendName: string, link: string): string {
  const name = friendName.trim();
  return `Hey${name ? ` ${name}` : ''}, I use Fynora to see where my money goes. I've sent you a question about yours. `
    + `You'll need a bank statement to see the answer. Only you see it. No bank login.\n\n${link}`;
}

export function whatsAppUrl(text: string): string {
  return `whatsapp://send?text=${encodeURIComponent(text)}`;
}

function say(day: string, options: Intl.DateTimeFormatOptions): string {
  return fromLocalDateString(day).toLocaleDateString('en-IN', options);
}

export function dayAndMonth(day: string | null | undefined): string {
  return day ? say(day, { day: 'numeric', month: 'long' }) : '';
}

/** "1 to 30 November 2026", saying the month and the year once when both ends share them. */
export function periodText(from: string | null, to: string | null): string {
  if (!from || !to) return '';
  const end = say(to, { day: 'numeric', month: 'long', year: 'numeric' });
  if (from === to) return end;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8, 10))} to ${end}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${dayAndMonth(from)} to ${end}`;
  return `${say(from, { day: 'numeric', month: 'long', year: 'numeric' })} to ${end}`;
}
