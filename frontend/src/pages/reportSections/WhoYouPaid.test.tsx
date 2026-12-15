import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WhoYouPaid } from './WhoYouPaid';
import type { ReportData, WhoAmount } from '../../api/endpoints';

function report(whoYouPaid: WhoAmount[] | undefined, unknownPayees = 0): ReportData {
  return { month: '2026-11', income: 0, expense: 0, categories: [], whoYouPaid, unknownPayees } as ReportData;
}

const NORMAL: WhoAmount[] = [
  { type: 'PERSON', amount: 42300 },
  { type: 'BUSINESS', amount: 38100 },
  { type: 'FINANCIAL_INSTITUTION', amount: 6900 },
  { type: 'UNKNOWN', amount: 10600 },
];

describe('WhoYouPaid', () => {
  it('is hidden when the month has no spending, or the server sends no split', () => {
    const { container, rerender } = render(<WhoYouPaid report={report([])} onTellUsWho={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<WhoYouPaid report={report(undefined)} onTellUsWho={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists each part with its amount and share, and the month total', () => {
    render(<WhoYouPaid report={report(NORMAL)} onTellUsWho={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Who you paid' })).toBeInTheDocument();
    expect(screen.getByText('₹97,900 out')).toBeInTheDocument();
    const legend = screen.getByRole('list', { name: 'Who you paid' });
    expect(legend.textContent).toContain('People₹42,30043%');
    expect(legend.textContent).toContain('Shops₹38,10039%');
    expect(legend.textContent).toContain('Banks₹6,9007%');
    expect(legend.textContent).toContain('Not sure₹10,60011%');
  });

  it('gives the bar an accessible label naming every part and share', () => {
    render(<WhoYouPaid report={report(NORMAL)} onTellUsWho={vi.fn()} />);
    expect(screen.getByRole('img', { name: 'People 43%, Shops 39%, Banks 7%, Not sure 11%' })).toBeInTheDocument();
  });

  it('says how many payees are not known yet, singular for one, and opens the list', async () => {
    const onTellUsWho = vi.fn();
    const { rerender } = render(<WhoYouPaid report={report(NORMAL, 4)} onTellUsWho={onTellUsWho} />);
    expect(screen.getByText('4 payees not known yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Tell us who' }));
    expect(onTellUsWho).toHaveBeenCalled();
    rerender(<WhoYouPaid report={report(NORMAL, 1)} onTellUsWho={onTellUsWho} />);
    expect(screen.getByText('1 payee not known yet')).toBeInTheDocument();
  });

  it('shows no footer when every payee is known', () => {
    render(<WhoYouPaid report={report(NORMAL, 0)} onTellUsWho={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Tell us who' })).not.toBeInTheDocument();
  });

  it('switches to a next step when Not sure is exactly half of the money', () => {
    render(<WhoYouPaid report={report([{ type: 'PERSON', amount: 500 }, { type: 'UNKNOWN', amount: 500 }], 6)} onTellUsWho={vi.fn()} />);
    expect(screen.getByText("Fynora can't tell yet who got most of this month's money.")).toBeInTheDocument();
    expect(screen.getByText("6 payees you pay often aren't known yet. You can tell us who they are.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tell us who they are' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Who you paid' })).not.toBeInTheDocument();
  });

  it('keeps the legend when Not sure is just under half', () => {
    render(<WhoYouPaid report={report([{ type: 'PERSON', amount: 501 }, { type: 'UNKNOWN', amount: 499 }], 6)} onTellUsWho={vi.fn()} />);
    expect(screen.getByRole('list', { name: 'Who you paid' })).toBeInTheDocument();
    expect(screen.queryByText("Fynora can't tell yet who got most of this month's money.")).not.toBeInTheDocument();
  });

  it('offers no button when mostly unknown but no payee can be asked about', () => {
    render(<WhoYouPaid report={report([{ type: 'UNKNOWN', amount: 900 }], 0)} onTellUsWho={vi.fn()} />);
    expect(screen.getByText("Fynora can't tell yet who got most of this month's money.")).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/aren't known/)).not.toBeInTheDocument();
  });

  it('shows a type this build does not know under Not sure', () => {
    render(<WhoYouPaid report={report([{ type: 'PERSON', amount: 700 }, { type: 'SOMETHING_NEW', amount: 100 }, { type: 'UNKNOWN', amount: 200 }])} onTellUsWho={vi.fn()} />);
    expect(screen.getByRole('list', { name: 'Who you paid' }).textContent).toContain('Not sure₹30030%');
  });
});
