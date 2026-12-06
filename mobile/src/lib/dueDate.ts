import { toLocalDateString } from './format';
import { dayMonth } from './personSummary';

/**
 * People Part 13: a loan's due date as its line says it -- the same words as the web
 * (frontend/src/lib/people.ts dueLine). "Due 5 Dec" up to and on the day; "Was due 5 Dec", in the
 * warning ink, from the day after, when the settle question starts asking.
 */
export function dueLine(dueDate: string, today: string): { text: string; late: boolean } {
  const late = dueDate < today;
  return { text: `${late ? 'Was due' : 'Due'} ${dayMonth(dueDate)}`, late };
}

/** Today on the user's calendar, YYYY-MM-DD. */
export function todayLocal(): string {
  return toLocalDateString(new Date());
}

/** The furthest a due date may be: ten years from today, as the server counts it (29 Feb gives 28 Feb,
 *  since ten years on is never a leap year). */
export function latestDueDate(today: string): string {
  const [y, m, d] = today.split('-');
  return `${Number(y) + 10}-${m}-${m === '02' && d === '29' ? '28' : d}`;
}
