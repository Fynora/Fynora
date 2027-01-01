import { describe, expect, it } from 'vitest';
import { dayMonth, daysBetween, formatDate, lastDayOf, longMonth, monthsBetween, withSep } from './calendar';

describe('formatDate', () => {
  it('shows a plain date as the day it says, in any time zone', () => {
    expect(formatDate('2027-03-12')).toBe('12 Mar 2027');
    expect(formatDate('2026-01-01')).toBe('1 Jan 2026');
    expect(formatDate('2028-02-29')).toBe('29 Feb 2028');
  });

  it('writes Sep, never Sept', () => {
    expect(formatDate('2026-09-30')).toBe('30 Sep 2026');
    expect(formatDate('2026-09-30', { day: 'numeric', month: 'long' })).toBe('30 September');
    expect(withSep('4 Sept, September')).toBe('4 Sep, September');
  });

  it('is empty when there is no date, or none that can be read', () => {
    expect([formatDate(null), formatDate(undefined), formatDate(''), formatDate('not a date')]).toEqual(['', '', '', '']);
  });

  it('shows a moment on the day it was here', () => {
    const noon = new Date(2026, 6, 14, 12);
    expect(formatDate(noon.toISOString())).toBe('14 Jul 2026');
  });
});

it('names a day without its year', () => {
  expect([dayMonth('2026-10-04'), dayMonth('2026-09-30')]).toEqual(['4 Oct', '30 Sep']);
});

it('counts whole days on the calendar', () => {
  expect(daysBetween('2026-12-29', '2026-12-29')).toBe(0);
  expect(daysBetween('2026-11-30', '2027-01-14')).toBe(45);
  expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
  expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1);
  expect(daysBetween('2026-12-29', '2026-12-28')).toBe(-1);
});

it('names a month in full, with its year when asked', () => {
  expect([longMonth('2026-09'), longMonth('2026-12', true), longMonth('2027-01')]).toEqual(['September', 'December 2026', 'January']);
});

it('lists months newest first, both ends included', () => {
  expect(monthsBetween('2026-11', '2027-02')).toEqual(['2027-02', '2027-01', '2026-12', '2026-11']);
  expect(monthsBetween('2026-11', '2026-11')).toEqual(['2026-11']);
  expect(monthsBetween('2026-12', '2026-11')).toEqual([]);
});

it('knows the last day of a month', () => {
  expect(['2026-12', '2026-04', '2027-02', '2028-02'].map(lastDayOf)).toEqual(['2026-12-31', '2026-04-30', '2027-02-28', '2028-02-29']);
});
