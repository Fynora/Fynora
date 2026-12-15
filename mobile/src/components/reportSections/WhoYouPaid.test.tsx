import { fireEvent, render, screen } from '@testing-library/react-native';
import { WhoYouPaid } from './WhoYouPaid';
import { ThemeProvider } from '../../theme';
import type { ReportData, WhoAmount } from '../../api/endpoints';

jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));

function report(whoYouPaid: WhoAmount[] | undefined, unknownPayees = 0): ReportData {
  return { month: '2026-11', income: 0, expense: 0, categories: [], whoYouPaid, unknownPayees } as ReportData;
}

const NORMAL: WhoAmount[] = [
  { type: 'PERSON', amount: 42300 },
  { type: 'BUSINESS', amount: 38100 },
  { type: 'FINANCIAL_INSTITUTION', amount: 6900 },
  { type: 'UNKNOWN', amount: 10600 },
];

function renderCard(r: ReportData, onTellUsWho = jest.fn()) {
  render(<ThemeProvider><WhoYouPaid report={r} onTellUsWho={onTellUsWho} /></ThemeProvider>);
  return onTellUsWho;
}

describe('WhoYouPaid (phone)', () => {
  it('is hidden when the month has no spending, or the server sends no split', () => {
    renderCard(report([]));
    expect(screen.queryByText('Who you paid')).not.toBeOnTheScreen();
  });

  it('is hidden for an older server', () => {
    renderCard(report(undefined));
    expect(screen.queryByText('Who you paid')).not.toBeOnTheScreen();
  });

  it('lists each part with its amount and share, and the month total', () => {
    renderCard(report(NORMAL));
    expect(screen.getByText('Who you paid')).toBeOnTheScreen();
    expect(screen.getByText('₹97,900 out')).toBeOnTheScreen();
    expect(screen.getByText('People')).toBeOnTheScreen();
    expect(screen.getByText('₹42,300')).toBeOnTheScreen();
    expect(screen.getByText('43%')).toBeOnTheScreen();
    expect(screen.getByText('Not sure')).toBeOnTheScreen();
    expect(screen.getByText('11%')).toBeOnTheScreen();
  });

  it('gives the bar an accessible label naming every part and share', () => {
    renderCard(report(NORMAL));
    expect(screen.getByLabelText('People 43%, Shops 39%, Banks 7%, Not sure 11%')).toBeOnTheScreen();
  });

  it('says how many payees are not known yet, singular for one, and opens the list', () => {
    const onTellUsWho = renderCard(report(NORMAL, 1));
    expect(screen.getByText('1 payee not known yet')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Tell us who' }));
    expect(onTellUsWho).toHaveBeenCalled();
  });

  it('switches to a next step when Not sure is exactly half of the money', () => {
    renderCard(report([{ type: 'PERSON', amount: 500 }, { type: 'UNKNOWN', amount: 500 }], 6));
    expect(screen.getByText("Fynora can't tell yet who got most of this month's money.")).toBeOnTheScreen();
    expect(screen.getByText("6 payees you pay often aren't known yet. You can tell us who they are.")).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Tell us who they are' })).toBeOnTheScreen();
    expect(screen.queryByText('People')).not.toBeOnTheScreen();
  });

  it('keeps the legend when Not sure is just under half', () => {
    renderCard(report([{ type: 'PERSON', amount: 501 }, { type: 'UNKNOWN', amount: 499 }], 6));
    expect(screen.getByText('People')).toBeOnTheScreen();
  });

  it('offers no button when mostly unknown but no payee can be asked about', () => {
    renderCard(report([{ type: 'UNKNOWN', amount: 900 }], 0));
    expect(screen.getByText("Fynora can't tell yet who got most of this month's money.")).toBeOnTheScreen();
    expect(screen.queryByRole('button')).not.toBeOnTheScreen();
  });
});
