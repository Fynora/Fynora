import type { PeopleListItem } from '../api/endpoints';
import { fmtCurrency } from './format';
import { dayMonth } from './personSummary';
import { isFamilyTag, RELATIONSHIP_GROUPS, shownRelationship } from './relationships';

// Mirrors frontend/src/lib/peopleList.ts; keep the two in step.

/** The People list's search: part of the name, ignoring case and spaces around what was typed. */
export function filterPeople(people: PeopleListItem[], query: string): PeopleListItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return people;
  return people.filter((p) => p.label.toLowerCase().includes(needle));
}

/**
 * What is open between you, in whole rupees: above zero they owe you, below zero you owe them.
 * Rounded by size, then signed: Math.round alone takes -450.5 to -450, a rupee under the card's ₹451.
 * Under half a rupee is nothing open.
 */
export function openRupees(p: PeopleListItem): number {
  const open = Math.sign(p.owedToUser) * Math.round(Math.abs(p.owedToUser));
  return open === 0 ? 0 : open; // never -0
}

export type OpenBalance = { amount: number; text: 'Owes you' | 'You owe'; tone: 'success' | 'danger' };

/** The amount at the right of a row with money open, without a sign; null when nothing is open. */
export function openBalance(p: PeopleListItem): OpenBalance | null {
  const open = openRupees(p);
  if (open > 0) return { amount: open, text: 'Owes you', tone: 'success' };
  if (open < 0) return { amount: -open, text: 'You owe', tone: 'danger' };
  return null;
}

/** "Owes you ₹700": the open balance as one phrase, for screen readers. */
export function openBalanceText(b: OpenBalance): string {
  return `${b.text} ${fmtCurrency(b.amount)}`;
}

/** The line under a person's name: their latest payment, else that you typed them in. */
export function peopleDetail(p: PeopleListItem): string | null {
  if (p.latest) return `Latest payment ${dayMonth(p.latest)}`;
  if (p.typed) return 'Typed in by you';
  return null;
}

/** Which colour a person's initials circle takes: the group of their tag. */
export type PeopleGroup = 'family' | 'shared' | 'service' | 'other';

export function peopleGroup(p: PeopleListItem): PeopleGroup {
  const tag = shownRelationship(p);
  if (!tag) return 'other';
  if (isFamilyTag(tag)) return 'family';
  const title = RELATIONSHIP_GROUPS.find((g) => g.tags.includes(tag))?.title;
  if (title === 'Shared money') return 'shared';
  if (title === 'Service') return 'service';
  return 'other';
}

/**
 * Up to two letters for the circle: the first letter of the first and last words. Dots, dashes and
 * underscores split words too, so a name kept from a UPI id still gives two. Letters are taken whole
 * (not UTF-16 halves), so a name in any script keeps its first character.
 */
export function initials(label: string): string {
  const words = label.split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = (word: string) => Array.from(word)[0] ?? '';
  const letters = words.length === 1 ? first(words[0]) : first(words[0]) + first(words[words.length - 1]);
  return letters.toUpperCase();
}

export type PeopleFilter = 'all' | 'owesYou' | 'youOwe' | 'family' | 'shared' | 'service';

export const FILTER_LABELS: Record<PeopleFilter, string> = {
  all: 'All',
  owesYou: 'Owes you',
  youOwe: 'You owe',
  family: 'Family',
  shared: 'Shared money',
  service: 'Service',
};

const FILTER_ORDER: PeopleFilter[] = ['all', 'owesYou', 'youOwe', 'family', 'shared', 'service'];

export function matchesFilter(p: PeopleListItem, filter: PeopleFilter): boolean {
  switch (filter) {
    case 'all': return true;
    case 'owesYou': return openRupees(p) > 0;
    case 'youOwe': return openRupees(p) < 0;
    default: return peopleGroup(p) === filter;
  }
}

/** The filters worth offering: All, then only those someone is in. */
export function peopleFilters(people: PeopleListItem[]): PeopleFilter[] {
  return FILTER_ORDER.filter((f) => f === 'all' || people.some((p) => matchesFilter(p, f)));
}

const FILTER_SCOPE: Record<Exclude<PeopleFilter, 'all'>, string> = {
  owesYou: 'among people who owe you',
  youOwe: 'among people you owe',
  family: 'in Family',
  shared: 'in Shared money',
  service: 'in Service',
};

/**
 * What the list says when nothing is shown. With a filter on it names the filter, so a search for
 * someone outside it doesn't read as if they don't exist.
 */
export function noMatchText(query: string, filter: PeopleFilter): string {
  const q = query.trim();
  const scope = filter === 'all' ? '' : ` ${FILTER_SCOPE[filter]}`;
  return q ? `No one called '${q}'${scope}.` : `No one${scope || ' here'}.`;
}

export interface PeopleTotals {
  owedToYou: number;
  owedToYouPeople: number;
  youOwe: number;
  youOwePeople: number;
  everyone: number;
  family: number;
  service: number;
}

/** The band at the top. Sums the rounded amounts the rows show, so the band and the rows agree. */
export function peopleTotals(people: PeopleListItem[]): PeopleTotals {
  const t: PeopleTotals = { owedToYou: 0, owedToYouPeople: 0, youOwe: 0, youOwePeople: 0, everyone: people.length, family: 0, service: 0 };
  for (const p of people) {
    const open = openRupees(p);
    if (open > 0) { t.owedToYou += open; t.owedToYouPeople += 1; }
    if (open < 0) { t.youOwe -= open; t.youOwePeople += 1; }
    const group = peopleGroup(p);
    if (group === 'family') t.family += 1;
    if (group === 'service') t.service += 1;
  }
  return t;
}

/** "1 person", "3 people". */
export function peopleCount(n: number): string {
  return n === 1 ? '1 person' : `${n} people`;
}

/**
 * The two sections: people with money open, largest amount first (either way), then everyone else
 * in the order the server sends (latest payment first). Ties keep the server's order.
 */
export function splitPeople(people: PeopleListItem[]): { open: PeopleListItem[]; rest: PeopleListItem[] } {
  const open = people.filter((p) => openRupees(p) !== 0);
  const rest = people.filter((p) => openRupees(p) === 0);
  // Array.prototype.sort is stable, so equal amounts stay in the server's order.
  open.sort((a, b) => Math.abs(openRupees(b)) - Math.abs(openRupees(a)));
  return { open, rest };
}
