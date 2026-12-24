import type { PassQuestion } from '../api/endpoints';
import { formatDate } from '../utils/date';

/**
 * The words and links of the sealed pass, one place for every screen that shows them. The mobile app
 * carries the same questions and message; keep the two in step.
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

export const PASS_PATH = '/pass';
/** The heading of the ready-made page, and so the title in every chat preview (scripts/prerender.mjs). */
export const PASS_PREVIEW_TITLE = 'A question only your statement can answer';
export const WHAT_FYNORA_IS = 'Fynora reads your bank statement and shows where your money went. No bank login.';

/** The code stays in the query: the page, and the preview a chat app shows, are the same for every pass. */
export function passLink(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, '')}${PASS_PATH}?c=${encodeURIComponent(code)}`;
}

/** The friend's name is only ever used here, on the sender's own device. */
export function passMessage(friendName: string, link: string): string {
  const name = friendName.trim();
  return `Hey${name ? ` ${name}` : ''}, I use Fynora to see where my money goes. I've sent you a question about yours. `
    + `You'll need a bank statement to see the answer. Only you see it. No bank login.\n\n${link}`;
}

export function whatsAppLink(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function dayAndMonth(day: string | null | undefined): string {
  return formatDate(day, { day: 'numeric', month: 'long' });
}

export function formatPassCode(code: string): string {
  return code.length === 10 ? `${code.slice(0, 5)} ${code.slice(5)}` : code;
}

/** "1 to 30 November 2026", saying the month and the year once when both ends share them. */
export function periodText(from: string | null, to: string | null): string {
  if (!from || !to) return '';
  const end = formatDate(to, { day: 'numeric', month: 'long', year: 'numeric' });
  if (from === to) return end;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${formatDate(from, { day: 'numeric' })} to ${end}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${dayAndMonth(from)} to ${end}`;
  return `${formatDate(from, { day: 'numeric', month: 'long', year: 'numeric' })} to ${end}`;
}

export function rupees(amount: number): string {
  return '₹' + Math.round(amount).toLocaleString('en-IN');
}

export const BUTTON_MAIN = 'flex w-full min-h-[3rem] items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold '
  + 'border border-primary bg-primary text-on-primary hover:bg-primary-dark disabled:opacity-50';
export const BUTTON_PLAIN = 'flex w-full min-h-[3rem] items-center justify-center rounded-xl px-4 py-2 text-sm font-semibold '
  + 'border border-border bg-card text-ink hover:bg-bg disabled:opacity-50';
export const PASS_HEADING = 'font-display text-2xl md:text-3xl font-extrabold tracking-tight text-ink text-balance focus:outline-none';
