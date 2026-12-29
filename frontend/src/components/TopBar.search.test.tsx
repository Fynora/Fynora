import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopBar } from './TopBar';
import { dashboardApi } from '../api/endpoints';
import { AuthProvider } from '../context/AuthContext';
import { ThemeProvider } from '../context/ThemeContext';
import { trackNavSearch, trackNavigation } from '../lib/trackNavigation';
import { FynOn, fynAskInWords } from '../test/FynOn';

vi.mock('../api/endpoints', () => ({
  dashboardApi: { summary: vi.fn() }, accountsApi: { list: vi.fn() }, categoriesApi: { list: vi.fn() }, transactionsApi: {},
  feedbackApi: {}, fynChatApi: {}, entitlementsApi: { mine: vi.fn() },
}));
vi.mock('../lib/trackNavigation', () => ({ trackNavSearch: vi.fn(), trackNavigation: vi.fn() }));

let at = '';
let go: NavigateFunction;
function Where() {
  const { pathname, search } = useLocation();
  go = useNavigate();
  at = pathname + search;
  return null;
}

function open(...entries: string[]) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <ThemeProvider><AuthProvider><FynOn><TopBar /><Where /></FynOn></AuthProvider></ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const box = () => screen.getByRole('searchbox', { name: 'Search transactions' });
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('the search box on the Transactions page', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(dashboardApi.summary).mockReset().mockResolvedValue({ notifications: [] } as never);
    vi.mocked(trackNavSearch).mockClear();
    vi.mocked(trackNavigation).mockClear();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('shows the search in the address and says what can be typed', () => {
    open('/app/transactions?q=tea');
    expect(box()).toHaveValue('tea');
    expect(box()).toHaveAttribute('placeholder', 'Name, amount or bank reference');
  });

  it('filters 300 ms after the last key, with no Enter', () => {
    open('/app/transactions?type=EXPENSE');
    type('s');
    wait(200);
    type('sw');
    wait(299);
    expect(at).toBe('/app/transactions?type=EXPENSE');
    wait(1);
    expect(at).toBe('/app/transactions?q=sw&type=EXPENSE');
    expect(box()).toHaveValue('sw');
  });

  it('keeps a space being typed between two words', () => {
    open('/app/transactions');
    type('tea ');
    wait(300);
    expect(at).toBe('/app/transactions?q=tea');
    expect(box()).toHaveValue('tea ');
  });

  it('filters at once on Enter, and only once', () => {
    open('/app', '/app/transactions');
    type('tea');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(at).toBe('/app/transactions?q=tea');
    wait(1000);
    act(() => { void go(-1); });
    expect(at).toBe('/app');
  });

  it('clears at once when the box is emptied', () => {
    open('/app/transactions?q=tea&type=EXPENSE');
    type('');
    expect(at).toBe('/app/transactions?type=EXPENSE');
  });

  it('follows the address, and drops what was half typed when it changes', () => {
    open('/app/transactions?q=tea', '/app/transactions?q=milk');
    type('milks');
    act(() => { void go(-1); });
    expect(box()).toHaveValue('tea');
    wait(1000);
    expect(at).toBe('/app/transactions?q=tea');
  });

  it('starts empty on the next page', () => {
    open('/app/transactions?q=tea');
    act(() => { void go('/app/budgets'); });
    expect(box()).toHaveValue('');
    expect(box()).toHaveAttribute('placeholder', 'Search transactions…');
  });

  it('counts one search however many letters it took, and never sends the words', () => {
    open('/app/transactions');
    for (const q of ['te', 'tea', 'teas']) { type(q); wait(300); }
    expect(trackNavSearch).toHaveBeenCalledExactlyOnceWith();
    expect(trackNavigation).not.toHaveBeenCalled();
  });

  it('still offers the words to Fyn, and stops filtering by them once asked', () => {
    open('/app/transactions');
    fireEvent.focus(box());
    type('cabs in June');
    wait(300);
    fireEvent.click(screen.getByRole('button', { name: 'Ask Fyn: cabs in June' }));
    expect(fynAskInWords).toHaveBeenCalledWith('cabs in June');
    expect(box()).toHaveValue('');
    expect(at).toBe('/app/transactions');
  });

  it('never moves a person who types on another page; Enter does', () => {
    open('/app/budgets');
    type('tea & 5');
    wait(5000);
    expect(at).toBe('/app/budgets');
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(at).toBe('/app/transactions?q=tea%20%26%205');
    expect(box()).toHaveValue('tea & 5');
    expect(trackNavigation).toHaveBeenCalledExactlyOnceWith('transactions', 'search');
  });
});
