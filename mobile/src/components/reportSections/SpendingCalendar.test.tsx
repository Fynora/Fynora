import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { SpendingCalendar } from './SpendingCalendar';
import { ThemeProvider } from '../../theme';

jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function renderMonth(month: string, onOpenDay = jest.fn()) {
  render(
    <ThemeProvider>
      <SpendingCalendar month={month} days={[{ date: `${month}-09`, amount: 450 }]} complete onOpenDay={onOpenDay} />
    </ThemeProvider>,
  );
  return onOpenDay;
}

/** The native elements directly under this one, past any component wrappers in between. */
const elements = (node: ReactTestInstance): ReactTestInstance[] =>
  node.children.flatMap((c) => (typeof c === 'string' ? [] : typeof c.type === 'string' ? [c] : elements(c)));
const textOf = (node: ReactTestInstance): string => node.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
const weeks = () => elements(screen.getByTestId('spend-calendar'));

describe('SpendingCalendar (phone)', () => {
  // The days used to sit in one wrapping row, each a seventh of the width as a percentage. At some
  // phone widths (360, 375, 402 and 430 points) seven of those add up to a hair more than the row, so
  // the seventh day moved to the next line and every date after it sat under the wrong weekday.
  // Jest does no layout, so this holds the structure that cannot wrap: one row of seven per week.
  it.each([
    ['starting on a Monday, 28 days', '2027-02', 4],
    ['starting on a Tuesday', '2026-12', 5],
    ['starting on a Saturday, 31 days', '2026-08', 6],
    ['starting on a Sunday', '2026-11', 6],
  ])('puts seven days in every row, each under its own weekday, for a month %s', (_, month, rows) => {
    renderMonth(month);
    expect(weeks()).toHaveLength(rows);
    const [year, mon] = month.split('-').map(Number);
    const seen: number[] = [];
    for (const week of weeks()) {
      expect(week).toHaveStyle({ flexDirection: 'row' });
      expect(StyleSheet.flatten(week.props.style).flexWrap).toBeUndefined();
      const slots = elements(week);
      expect(slots).toHaveLength(7);
      slots.forEach((slot, column) => {
        const day = textOf(slot);
        if (!day) return;
        seen.push(Number(day));
        expect((new Date(year, mon - 1, Number(day)).getDay() + 6) % 7).toBe(column);
      });
    }
    expect(seen).toEqual(Array.from({ length: new Date(year, mon, 0).getDate() }, (_unused, i) => i + 1));
  });

  it('shares the width equally between days and headings, so the columns line up', () => {
    renderMonth('2026-12');
    const headings = elements(screen.getByTestId('spend-calendar-week', { includeHiddenElements: true }));
    expect(headings.map(textOf)).toEqual(WEEK);
    for (const cell of [...headings, ...weeks().flatMap(elements)]) {
      const style = StyleSheet.flatten(cell.props.style);
      expect(style).toMatchObject({ flex: 1 });
      expect(style.width).toBeUndefined();
    }
  });

  // At the largest iPhone text size an uncapped number outgrew its box, and 20 and 27 both read "2".
  it('stops a day number growing before two digits outgrow the box', () => {
    renderMonth('2026-12');
    for (const day of ['1', '9', '27']) expect(screen.getByText(day).props.maxFontSizeMultiplier).toBe(1.4);
  });

  it('opens the day that was pressed', () => {
    const onOpenDay = renderMonth('2026-12');
    fireEvent.press(screen.getByRole('button', { name: /9.*450/ }));
    expect(onOpenDay).toHaveBeenCalledWith('2026-12-09');
  });
});
