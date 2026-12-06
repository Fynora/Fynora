import { describe, it, expect } from 'vitest';
import type { PeopleListItem } from '../api/endpoints';
import { filterPeople, peopleSubLine } from './peopleList';

// Every name and amount here is invented.
function item(overrides: Partial<PeopleListItem> = {}): PeopleListItem {
  return {
    personKey: 'vpa:sample.k', label: 'Sample Kiran', latest: '2026-12-03', typed: false,
    relationship: null, family: false, owedToUser: 0, ...overrides,
  };
}

describe('filterPeople', () => {
  const list = [item({ personKey: 'a', label: 'Sample Ramesh' }), item({ personKey: 'b', label: 'Priya Sample' })];

  it('keeps everyone for a blank search', () => {
    expect(filterPeople(list, '')).toHaveLength(2);
    expect(filterPeople(list, '   ')).toHaveLength(2);
  });

  it('matches part of the name, ignoring case and spaces around it', () => {
    expect(filterPeople(list, ' rAMe ').map((p) => p.personKey)).toEqual(['a']);
    expect(filterPeople(list, 'sample').map((p) => p.personKey)).toEqual(['a', 'b']);
    expect(filterPeople(list, 'zz')).toEqual([]);
  });
});

describe('peopleSubLine', () => {
  it('says what they owe you while money is open', () => {
    expect(peopleSubLine(item({ owedToUser: 700 }))).toEqual({ text: 'Owes you ₹700', tone: 'success' });
  });

  it('says what you owe them, without a minus sign', () => {
    expect(peopleSubLine(item({ owedToUser: -1200 }))).toEqual({ text: 'You owe ₹1,200', tone: 'danger' });
  });

  it('rounds paise the way the balance lines do, and treats under half a rupee as nothing open', () => {
    expect(peopleSubLine(item({ owedToUser: 699.6 }))?.text).toBe('Owes you ₹700');
    expect(peopleSubLine(item({ owedToUser: 0.4 }))).toEqual({ text: 'Latest payment 3 Dec', tone: 'muted' });
  });

  it('rounds half a rupee the same way in both directions, as the With people card does', () => {
    expect(peopleSubLine(item({ owedToUser: 450.5 }))?.text).toBe('Owes you ₹451');
    expect(peopleSubLine(item({ owedToUser: -450.5 }))?.text).toBe('You owe ₹451');
    expect(peopleSubLine(item({ owedToUser: -0.5 }))?.text).toBe('You owe ₹1');
  });

  it('gives the latest payment when nothing is open', () => {
    expect(peopleSubLine(item({ owedToUser: 0 }))).toEqual({ text: 'Latest payment 3 Dec', tone: 'muted' });
  });

  it('says a typed-in person with no payment was typed in', () => {
    expect(peopleSubLine(item({ typed: true, latest: null }))).toEqual({ text: 'Typed in by you', tone: 'muted' });
  });

  it('says nothing more for someone with no payment who was not typed in', () => {
    expect(peopleSubLine(item({ latest: null }))).toBeNull();
  });
});
