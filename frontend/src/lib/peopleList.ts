import type { PeopleListItem } from '../api/endpoints';
import { dayMonth, rupees } from './people';

/** The People list's search: part of the name, ignoring case and spaces around what was typed. */
export function filterPeople(people: PeopleListItem[], query: string): PeopleListItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return people;
  return people.filter((p) => p.label.toLowerCase().includes(needle));
}

export type PeopleSubLine = { text: string; tone: 'success' | 'danger' | 'muted' };

/**
 * The one line under a person's name: what is open between you (rounded to the rupee, like the
 * balance lines elsewhere), else their latest payment, else that you typed them in.
 */
export function peopleSubLine(p: PeopleListItem): PeopleSubLine | null {
  // Rounded by size, then signed: Math.round alone takes -450.5 to -450, a rupee under the card's ₹451.
  const open = Math.sign(p.owedToUser) * Math.round(Math.abs(p.owedToUser));
  if (open > 0) return { text: `Owes you ${rupees(open)}`, tone: 'success' };
  if (open < 0) return { text: `You owe ${rupees(-open)}`, tone: 'danger' };
  if (p.latest) return { text: `Latest payment ${dayMonth(p.latest)}`, tone: 'muted' };
  if (p.typed) return { text: 'Typed in by you', tone: 'muted' };
  return null;
}
