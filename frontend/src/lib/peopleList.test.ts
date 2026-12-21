import { describe, it, expect } from 'vitest';
import type { PeopleListItem } from '../api/endpoints';
import {
  filterPeople, initials, matchesFilter, noMatchText, openBalance, openBalanceText, openRupees, peopleCount, peopleDetail,
  peopleFilters, peopleGroup, peopleTotals, splitPeople,
} from './peopleList';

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

describe('openRupees and openBalance', () => {
  it('says what they owe you, and what you owe them without a minus sign', () => {
    expect(openBalance(item({ owedToUser: 700 }))).toEqual({ amount: 700, text: 'Owes you', tone: 'success' });
    expect(openBalance(item({ owedToUser: -1200 }))).toEqual({ amount: 1200, text: 'You owe', tone: 'danger' });
    expect(openBalanceText({ amount: 1200, text: 'You owe', tone: 'danger' })).toBe('You owe ₹1,200');
  });

  it('rounds paise the way the balance lines do, and treats under half a rupee as nothing open', () => {
    expect(openRupees(item({ owedToUser: 699.6 }))).toBe(700);
    expect(openBalance(item({ owedToUser: 0.4 }))).toBeNull();
    expect(Object.is(openRupees(item({ owedToUser: -0.4 })), 0)).toBe(true);
  });

  it('rounds half a rupee the same way in both directions, as the With people card does', () => {
    expect(openRupees(item({ owedToUser: 450.5 }))).toBe(451);
    expect(openRupees(item({ owedToUser: -450.5 }))).toBe(-451);
    expect(openRupees(item({ owedToUser: -0.5 }))).toBe(-1);
  });
});

describe('peopleDetail', () => {
  it('gives the latest payment, even while money is open', () => {
    expect(peopleDetail(item())).toBe('Latest payment 3 Dec');
    expect(peopleDetail(item({ owedToUser: 500 }))).toBe('Latest payment 3 Dec');
  });

  it('says a typed-in person with no payment was typed in', () => {
    expect(peopleDetail(item({ typed: true, latest: null }))).toBe('Typed in by you');
  });

  it('says nothing for someone with no payment who was not typed in', () => {
    expect(peopleDetail(item({ latest: null }))).toBeNull();
  });
});

describe('peopleGroup', () => {
  it('follows the tag groups, with an old family switch counted as family', () => {
    expect(peopleGroup(item({ relationship: 'PARENT' }))).toBe('family');
    expect(peopleGroup(item({ family: true }))).toBe('family');
    expect(peopleGroup(item({ relationship: 'FLATMATE' }))).toBe('shared');
    expect(peopleGroup(item({ relationship: 'DHOBI' }))).toBe('service');
    expect(peopleGroup(item({ relationship: 'OTHER' }))).toBe('other');
    expect(peopleGroup(item())).toBe('other');
  });
});

describe('initials', () => {
  it('takes the first letters of the first and last words', () => {
    expect(initials('Sample Kiran')).toBe('SK');
    expect(initials('sample middle kiran')).toBe('SK');
    expect(initials('  Sample  ')).toBe('S');
  });

  it('splits on dots, dashes and underscores as well', () => {
    expect(initials('sample.kiran')).toBe('SK');
    expect(initials('sample_k-r')).toBe('SR');
  });

  it('keeps a whole first character outside the Latin alphabet', () => {
    expect(initials('सैंपल किरण')).toBe('सक');
    expect(initials('😀 Sample')).toBe('😀S');
  });

  it('shows a question mark for a name with no letters at all', () => {
    expect(initials('')).toBe('?');
    expect(initials(' . ')).toBe('?');
  });
});

describe('filters', () => {
  const list = [
    item({ personKey: 'owes', owedToUser: 300 }),
    item({ personKey: 'owed', owedToUser: -300 }),
    item({ personKey: 'cook', relationship: 'COOK' }),
    item({ personKey: 'mum', family: true }),
  ];

  it('offers All, then only filters someone is in, in a fixed order', () => {
    expect(peopleFilters(list)).toEqual(['all', 'owesYou', 'youOwe', 'family', 'service']);
    expect(peopleFilters([])).toEqual(['all']);
    expect(peopleFilters([item({ owedToUser: 0.3 })])).toEqual(['all']);
  });

  it('matches each person to their filter', () => {
    expect(list.filter((p) => matchesFilter(p, 'owesYou')).map((p) => p.personKey)).toEqual(['owes']);
    expect(list.filter((p) => matchesFilter(p, 'youOwe')).map((p) => p.personKey)).toEqual(['owed']);
    expect(list.filter((p) => matchesFilter(p, 'service')).map((p) => p.personKey)).toEqual(['cook']);
    expect(list.filter((p) => matchesFilter(p, 'family')).map((p) => p.personKey)).toEqual(['mum']);
    expect(list.filter((p) => matchesFilter(p, 'all'))).toHaveLength(4);
  });
});

describe('peopleTotals', () => {
  it('adds up the rounded amounts the rows show, and counts family and service', () => {
    const t = peopleTotals([
      item({ owedToUser: 450.5 }), item({ owedToUser: 99.5 }), item({ owedToUser: -1200.4 }), item({ owedToUser: 0.4 }),
      item({ relationship: 'SPOUSE' }), item({ family: true }), item({ relationship: 'MAID' }),
    ]);
    expect(t).toEqual({ owedToYou: 551, owedToYouPeople: 2, youOwe: 1200, youOwePeople: 1, everyone: 7, family: 2, service: 1 });
  });

  it('is all zeros for no one', () => {
    expect(peopleTotals([])).toEqual({ owedToYou: 0, owedToYouPeople: 0, youOwe: 0, youOwePeople: 0, everyone: 0, family: 0, service: 0 });
  });

  it('counts people in words', () => {
    expect(peopleCount(1)).toBe('1 person');
    expect(peopleCount(0)).toBe('0 people');
    expect(peopleCount(3)).toBe('3 people');
  });
});

describe('splitPeople', () => {
  it('puts open balances first, largest either way, and keeps the server order for ties and the rest', () => {
    const { open, rest } = splitPeople([
      item({ personKey: 'a' }),
      item({ personKey: 'small', owedToUser: 100 }),
      item({ personKey: 'b', owedToUser: 0.2 }),
      item({ personKey: 'big-owed', owedToUser: -900 }),
      item({ personKey: 'tie-1', owedToUser: 500 }),
      item({ personKey: 'tie-2', owedToUser: -500 }),
      item({ personKey: 'c' }),
    ]);
    expect(open.map((p) => p.personKey)).toEqual(['big-owed', 'tie-1', 'tie-2', 'small']);
    expect(rest.map((p) => p.personKey)).toEqual(['a', 'b', 'c']);
  });

  it('leaves the list it was given untouched', () => {
    const list = [item({ personKey: 'x', owedToUser: 1 }), item({ personKey: 'y', owedToUser: 2 })];
    splitPeople(list);
    expect(list.map((p) => p.personKey)).toEqual(['x', 'y']);
  });
});

describe('noMatchText', () => {
  it('names who was searched for', () => {
    expect(noMatchText('  ravi ', 'all')).toBe("No one called 'ravi'.");
  });

  it('names the filter too, so the person does not read as missing', () => {
    expect(noMatchText('ravi', 'family')).toBe("No one called 'ravi' in Family.");
    expect(noMatchText('ravi', 'owesYou')).toBe("No one called 'ravi' among people who owe you.");
    expect(noMatchText('ravi', 'youOwe')).toBe("No one called 'ravi' among people you owe.");
  });

  it('says no one is here without a search', () => {
    expect(noMatchText(' ', 'all')).toBe('No one here.');
    expect(noMatchText('', 'service')).toBe('No one in Service.');
  });
});
