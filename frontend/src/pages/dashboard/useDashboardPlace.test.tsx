import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { useDashboardPlace } from './useDashboardPlace';

const scrollTo = vi.fn();

function Dashboard() {
  const [ready, setReady] = useState(false);
  const { start, remember } = useDashboardPlace(ready);
  return (
    <>
      <p data-testid="start">{JSON.stringify(start)}</p>
      <button onClick={() => setReady(true)}>loaded</button>
      <Link to="/list" onClick={() => remember({ month: '2026-10', part: 'rent' })}>See payments</Link>
      <Link to="/list">Somewhere else</Link>
    </>
  );
}
const open = () => render(
  <BrowserRouter><Routes><Route path="/" element={<Dashboard />} /><Route path="/list" element={<Link to="/">Dashboard</Link>} /></Routes></BrowserRouter>);
const back = () => act(async () => {
  const done = new Promise((r) => { window.addEventListener('popstate', r, { once: true }); });
  window.history.back();
  await done;
});

describe('useDashboardPlace', () => {
  beforeEach(() => {
    window.history.pushState(null, '', '/');
    scrollTo.mockReset();
    window.scrollTo = scrollTo;
    Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
  });

  it('comes back to the same month, the same part and the same height, once the page has its content', async () => {
    open();
    expect(screen.getByTestId('start')).toHaveTextContent('null');
    await userEvent.click(screen.getByText('See payments'));
    await back();
    expect(JSON.parse(screen.getByTestId('start').textContent!)).toEqual({ month: '2026-10', part: 'rent', y: 640 });
    expect(scrollTo).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('loaded'));
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 640);
  });

  it('starts afresh on a new visit', async () => {
    open();
    await userEvent.click(screen.getByText('See payments'));
    await userEvent.click(screen.getByText('Dashboard'));
    expect(screen.getByTestId('start')).toHaveTextContent('null');
    await userEvent.click(screen.getByText('loaded'));
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
