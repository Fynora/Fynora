import { fireEvent, render, screen as view, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { aCoverage, aGroup, aStatement } from '../../test/statementData';
import { timelineRow, type GapBar } from '../../lib/statementTimeline';
import type { AccountStatementGroup } from '../../types';
import { CoverBand } from './CoverBand';
import { YearStrip } from './YearStrip';

const months = (from: number, to: number, year = 2026) => Array.from({ length: to - from + 1 }, (_, i) => {
  const m = String(from + i).padStart(2, '0');
  return aStatement(`${year}-${m}`, `${year}-${m}-01`, `${year}-${m}-28`);
});
const sbi = aGroup('sbi', 'SBI Savings', [...months(1, 5), aStatement('old', '2026-01-01', '2026-01-28', { supersededBy: '2026-01' })]);
const gapsOf = (g: AccountStatementGroup, ...gaps: [string, string][]) => timelineRow(g, aCoverage(g, gaps));

function band(over: Partial<Parameters<typeof CoverBand>[0]['screen']> = {}) {
  const props = { setYear: jest.fn(), onOpenGap: jest.fn<void, [GapBar]>(), onImport: jest.fn() };
  render(
    <CoverBand
      screen={{ groups: [sbi], rows: [gapsOf(sbi)], year: 2026, years: { first: 2025, last: 2026 }, setYear: props.setYear, short: null, checkingGaps: false, ...over }}
      onOpenGap={props.onOpenGap} onImport={props.onImport}
    />,
  );
  return props;
}

describe('CoverBand', () => {
  it('counts the statements that count, and says none are missed', () => {
    band();
    expect(view.getByRole('header')).toHaveTextContent('5 statements in 2026');
    expect(view.getByText('No days missed between your statements.')).toBeOnTheScreen();
    expect(view.queryByText("See what's not covered")).toBeNull();
  });
  it('has arrows named by their year, off at the ends', () => {
    const { setYear } = band();
    expect(view.getByRole('button', { name: 'Year 2027' })).toBeDisabled();
    fireEvent.press(view.getByRole('button', { name: 'Year 2025' }));
    expect(setYear).toHaveBeenCalledWith(2025);
  });
  it('puts the arrows under the words at big text, so no word is split', () => {
    const size = jest.spyOn(Dimensions, 'get');
    const direction = () => StyleSheet.flatten(view.getByTestId('band-head').props.style).flexDirection;
    size.mockReturnValue({ width: 375, height: 667, scale: 2, fontScale: 1.5 });
    band();
    expect(direction()).toBe('row');
    view.unmount();
    size.mockReturnValue({ width: 375, height: 667, scale: 2, fontScale: 1.6 });
    band();
    expect(direction()).toBe('column');
    expect(view.getByRole('header').props.maxFontSizeMultiplier).toBe(1.8);
    size.mockRestore();
  });
  it('has no arrows for one year', () => {
    band({ years: { first: 2026, last: 2026 } });
    expect(view.queryByRole('button')).toBeNull();
  });
  it('opens the only gap, and leaves several to the rows', () => {
    const row = gapsOf(sbi, ['2026-06-01', '2026-06-30']);
    const { onOpenGap } = band({ rows: [row] });
    fireEvent.press(view.getByRole('button', { name: "See what's not covered" }));
    expect(onOpenGap).toHaveBeenCalledWith(row.gaps[0]);
    view.unmount();
    band({ rows: [gapsOf(sbi, ['2026-06-01', '2026-06-30'], ['2026-08-01', '2026-08-31'])] });
    expect(view.getByText('2 stretches have no statement.')).toBeOnTheScreen();
    expect(view.queryByText("See what's not covered")).toBeNull();
  });
  it('says nothing about gaps while they are checked, and names a year with none', () => {
    band({ checkingGaps: true, year: 2025 });
    expect(view.getByRole('header')).toHaveTextContent('No statements in 2025');
    expect(view.queryByText(/gap|missed/)).toBeNull();
  });
  it('has a sentence and no arrows for a short history', () => {
    band({ short: { title: 'SBI Savings is covered from 1 to 31 May 2026', line: '1 statement.' } });
    expect(view.getByText('SBI Savings is covered from 1 to 31 May 2026')).toBeOnTheScreen();
    expect(view.getByText('1 statement.')).toBeOnTheScreen();
    expect(view.queryByRole('button')).toBeNull();
  });
  it('explains the screen and offers an import when there is no statement', () => {
    const { onImport } = band({ groups: [], rows: [] });
    expect(view.getByText('Every statement you import is kept here')).toBeOnTheScreen();
    fireEvent.press(view.getByRole('button', { name: 'Import a statement' }));
    expect(onImport).toHaveBeenCalled();
  });
});

describe('YearStrip', () => {
  const styleOf = (el: { props: { style?: unknown } }) => StyleSheet.flatten(el.props.style as never) as { left: string; width: string; top: number; height: number };
  // The drawing is hidden from screen readers, which hear the sentence on the picture instead.
  const drawn = (id: string) => view.queryAllByTestId(id, { includeHiddenElements: true });
  const strip = (g: AccountStatementGroup, gaps: [string, string][] = [], year = 2026, today = '2026-07-01') =>
    render(<YearStrip row={gapsOf(g, ...gaps)} year={year} today={today} />);

  it('is one picture with a sentence, and nothing to press', () => {
    strip(sbi, [['2026-06-01', '2026-06-30']]);
    expect(view.getByRole('image', { name: '2026: 5 statements, none for 1 to 30 June' })).toBeOnTheScreen();
    expect(view.queryByRole('button')).toBeNull();
    expect(drawn('strip-covered')).toHaveLength(5);
    expect(drawn('strip-gap')).toHaveLength(1);
  });
  it('places a stretch by its days', () => {
    strip(aGroup('a', 'A', [aStatement('x', '2026-01-01', '2026-12-31')]));
    expect(styleOf(drawn('strip-covered')[0])).toMatchObject({ left: '0%', width: '100%' });
  });
  it('puts statements that share days on two levels, and a gap over the whole height', () => {
    strip(aGroup('a', 'A', [aStatement('x', '2026-01-01', '2026-03-31'), aStatement('y', '2026-02-01', '2026-04-30')]));
    const [a, b] = drawn('strip-covered').map(styleOf);
    expect(b.top).toBeGreaterThanOrEqual(a.top + a.height);
  });
  it('needs one level in a year whose statements share no days', () => {
    const g = aGroup('a', 'A', [aStatement('x', '2025-01-01', '2025-03-31'), aStatement('y', '2025-02-01', '2025-04-30'), aStatement('z', '2026-01-01', '2026-01-31')]);
    strip(g, [], 2026);
    expect(styleOf(drawn('strip-track')[0]).height).toBe(14);
  });
  it('has the today line only in its own year, inside the strip', () => {
    strip(sbi, [], 2026, '2025-07-01');
    expect(drawn('strip-today')).toHaveLength(0);
    for (const [today, left] of [['2026-01-01', 0], ['2026-12-31', 364 / 365]] as const) {
      view.unmount();
      strip(sbi, [], 2026, today);
      expect(parseFloat(styleOf(drawn('strip-today')[0]).left)).toBeCloseTo(left * 100, 5);
    }
  });
  it('has room for 29 February', () => {
    strip(aGroup('a', 'A', [aStatement('x', '2028-02-29', '2028-02-29')]), [], 2028, '2028-02-29');
    expect(parseFloat(styleOf(drawn('strip-covered')[0]).left)).toBeCloseTo((59 / 366) * 100, 5);
    expect(within(view.getByTestId('year-strip')).queryByRole('button')).toBeNull();
  });
  it('keeps a one-day statement on 31 December inside', () => {
    strip(aGroup('a', 'A', [aStatement('x', '2026-12-31', '2026-12-31')]));
    expect(parseFloat(styleOf(drawn('strip-covered')[0]).left)).toBe(99);
  });
});
