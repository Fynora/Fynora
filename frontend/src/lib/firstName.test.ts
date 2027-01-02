import { describe, expect, it } from 'vitest';
import { firstNameOf } from './firstName';

describe('firstNameOf', () => {
  it.each([
    ['Asha Verma', 'Asha'],
    ['  Asha   Verma ', 'Asha'],
    ['ASHA VERMA', 'Asha'],
    ['asha', 'Asha'],
    ['Dr. Asha Verma', 'Asha'],
    ['Smt ASHA VERMA', 'Asha'],
    ['McKenna Rao', 'McKenna'],
    ['Om Rao', 'Om'],
    ['OM RAO', 'Om'],
    ["D'Souza Maria", "D'Souza"],
    ["D'SOUZA MARIA", "D'Souza"],
    ['anna-maria rao', 'Anna-Maria'],
    ['आशा वर्मा', 'आशा'],
  ])('%s is greeted as %s', (fullName, first) => {
    expect(firstNameOf(fullName)).toBe(first);
  });

  it.each([
    ['an email address saved as the name', 'asha@example.com'],
    ['an Apple relay address', 'x7k2p9@example.com'],
    ['an initial', 'A. Verma'],
    ['a bare initial', 'A Verma'],
    ['joined initials', 'A.K. Verma'],
    ['two capitals', 'AK Verma'],
    ['only a title', 'Mr.'],
    ['a very long word', 'A'.repeat(17)],
    ['blanks', '   '],
    ['nothing', ''],
    ['null', null],
    ['undefined', undefined],
  ])('gives no name for %s', (_what, fullName) => {
    expect(firstNameOf(fullName)).toBeNull();
  });

  it('still greets a name exactly at the length limit', () => {
    expect(firstNameOf(`A${'a'.repeat(15)}`)).toHaveLength(16);
  });
});
