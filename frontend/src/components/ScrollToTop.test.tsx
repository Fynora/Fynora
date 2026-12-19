import { useEffect } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import App from '../App';
import { ScrollToTop } from './ScrollToTop';

vi.mock('../api/endpoints', () => ({
  authApi: { login: vi.fn(), logout: vi.fn(), register: vi.fn(), refresh: vi.fn() },
  userApi: { get: vi.fn(), update: vi.fn() },
}));

let scrollTo: MockInstance<typeof window.scrollTo>;
beforeEach(() => {
  scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  scrollTo.mockRestore();
});

function Page({ name, onShown }: { name: string; onShown?: () => void }) {
  const navigate = useNavigate();
  useEffect(() => { onShown?.(); }, [onShown]);
  return (
    <>
      <h1>{name}</h1>
      <Link to="/two">To two</Link>
      <Link to="/two#part">To a part of two</Link>
      <Link to="/one">To one</Link>
      <Link to="/one?tab=b">Same page, other tab</Link>
      <Link to="/one#part">To a part of one</Link>
      <button onClick={() => void navigate('/two', { replace: true })}>Replace with two</button>
      <button onClick={() => void navigate(-1)}>Back</button>
    </>
  );
}

function renderPages(onTwoShown?: () => void) {
  render(
    <MemoryRouter initialEntries={['/one']}>
      <ScrollToTop />
      <Routes>
        <Route path="/one" element={<Page name="One" />} />
        <Route path="/two" element={<Page name="Two" onShown={onTwoShown} />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ScrollToTop', () => {
  it('leaves the first page alone, so a reload keeps its place', () => {
    renderPages();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('goes to the top when a link opens another page', () => {
    renderPages();
    fireEvent.click(screen.getByRole('link', { name: 'To two' }));
    expect(screen.getByRole('heading')).toHaveTextContent('Two');
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });

  it('goes to the top when a redirect replaces the page', () => {
    renderPages();
    fireEvent.click(screen.getByRole('button', { name: 'Replace with two' }));
    expect(screen.getByRole('heading')).toHaveTextContent('Two');
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });

  it('stays put when only the query changes, such as a tab or a filter', () => {
    renderPages();
    fireEvent.click(screen.getByRole('link', { name: 'Same page, other tab' }));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('goes to the top when a link opens the page already shown', () => {
    renderPages();
    fireEvent.click(screen.getByRole('link', { name: 'To one' }));
    expect(screen.getByRole('heading')).toHaveTextContent('One');
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);

    fireEvent.click(screen.getByRole('link', { name: 'To one' }));
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('stays put when a filter is cleared, or a link goes to a part of the same page', () => {
    renderPages();
    fireEvent.click(screen.getByRole('link', { name: 'Same page, other tab' }));
    // Choosing the same tab again, then leaving it: the page keeps its place both times.
    fireEvent.click(screen.getByRole('link', { name: 'Same page, other tab' }));
    fireEvent.click(screen.getByRole('link', { name: 'To one' }));
    fireEvent.click(screen.getByRole('link', { name: 'To a part of one' }));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leaves Back to the browser, which returns to the earlier height, and resets again after it', () => {
    renderPages();
    fireEvent.click(screen.getByRole('link', { name: 'To two' }));
    scrollTo.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading')).toHaveTextContent('One');
    expect(scrollTo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('link', { name: 'Same page, other tab' }));
    expect(scrollTo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('link', { name: 'To two' }));
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
  });

  it('runs before the new page scrolls to a section of its own, so the section wins', () => {
    const order: string[] = [];
    scrollTo.mockImplementation(() => void order.push('top'));
    renderPages(() => order.push('section'));
    fireEvent.click(screen.getByRole('link', { name: 'To a part of two' }));
    expect(order).toEqual(['top', 'section']);
  });
});

describe('the app', () => {
  afterEach(() => window.history.pushState({}, '', '/'));

  it.each([
    // The homepage footer and the footer of every other public page.
    ['/', '/privacy', 'Privacy'],
    ['/shipping-policy', '/terms', 'Terms'],
  ])('opens a page followed from %s at the top', async (from, to, heading) => {
    window.history.pushState({}, '', from);
    const { container } = render(<App />);
    const link = await waitFor(() => {
      const found = container.querySelector<HTMLAnchorElement>(`footer a[href="${to}"]`);
      expect(found).not.toBeNull();
      return found!;
    });
    scrollTo.mockClear();
    fireEvent.click(link);
    await waitFor(() => expect(container.querySelector('h1')?.textContent).toContain(heading));
    expect(window.location.pathname).toBe(to);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('goes to the top when the footer link names the page already shown', async () => {
    window.history.pushState({}, '', '/shipping-policy');
    const { container } = render(<App />);
    const link = await waitFor(() => {
      const found = container.querySelector<HTMLAnchorElement>('footer a[href="/shipping-policy"]');
      expect(found).not.toBeNull();
      return found!;
    });
    scrollTo.mockClear();
    fireEvent.click(link);
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
    expect(window.location.pathname).toBe('/shipping-policy');
  });
});
