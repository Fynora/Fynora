import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from './App';
import { authApi, userApi } from './api/endpoints';
import { setAdminToken } from './api/client';
import { IDLE_LIMIT_MS, LAST_ACTIVITY_KEY } from './lib/idleSignOut';

/**
 * What one admin loaded must never reach the next one who signs in on the same tab: the second may
 * not hold the permission the first needed to load it. Signing out is an in-app navigation, not a
 * page load, so nothing is dropped unless the app drops it. Same tests as the user app's
 * App.accountChange.test.tsx.
 *
 * Rendered through the real App, because the thing under test is how its providers are wired. Two
 * public pages are swapped for small stand-ins -- one that signs in and out, one that shows a figure
 * -- placed on separate routes as the real sign-in page and the real admin pages are.
 */

let signingInAs = 'A';

vi.mock('./api/endpoints', () => ({
  authApi: {
    login: vi.fn(async () => ({
      token: `token-${signingInAs}`,
      refreshToken: 'unused-by-web',
      email: `${signingInAs.toLowerCase()}@example.test`,
      fullName: signingInAs,
      phoneVerified: true,
    })),
    logout: vi.fn(async () => ({})),
    refresh: vi.fn(() => Promise.reject(new Error('no session'))),
  },
  meApi: { access: vi.fn(async () => ({ permissions: ['AUDIT_VIEW'], roles: [] })) },
  setupApi: { status: vi.fn(async () => ({ setupRequired: false })) },
  userApi: { get: vi.fn() },
}));

vi.mock('./pages/ForgotPassword', async () => {
  const { Link } = await import('react-router-dom');
  const { useAdminAuth } = await import('./context/AdminAuthContext');
  return {
    default: function SignInStandIn() {
      const { email, login, logout } = useAdminAuth();
      return (
        <div>
          <p data-testid="who">{email ?? 'nobody'}</p>
          <button onClick={() => void login('anyone', 'any')}>Sign in</button>
          <button onClick={logout}>Sign out</button>
          <Link to="/reset-password">See figures</Link>
        </div>
      );
    },
  };
});

// Every figure put on screen since the last reset, not only the one left there at the end: a figure
// that is shown and then replaced has still been shown.
const shown: string[] = [];
let answerLate: (value: string) => void = () => {};

vi.mock('./pages/ResetPassword', async () => {
  const { Link } = await import('react-router-dom');
  const { useQuery, useQueryClient } = await import('@tanstack/react-query');
  const { userApi: api } = await import('./api/endpoints');
  return {
    default: function FiguresStandIn() {
      const queryClient = useQueryClient();
      const { data } = useQuery({ queryKey: ['admin-figure'], queryFn: () => api.get() });
      const figure = (data as unknown as string | undefined) ?? 'loading';
      shown.push(figure);
      return (
        <div>
          <p data-testid="figure">{figure}</p>
          {/* The shape several screens use: call the server, then store its answer by key. */}
          <button
            onClick={() => {
              void new Promise<string>((resolve) => { answerLate = resolve; })
                .then((value) => queryClient.setQueryData(['admin-figure'], value));
            }}
          >
            Save something
          </button>
          <Link to="/forgot-password">Back</Link>
        </div>
      );
    },
  };
});

const figureRequest = vi.mocked(userApi.get) as unknown as ReturnType<typeof vi.fn<() => Promise<string>>>;

/** Runs something late and gives React Query, which notifies on a timer, time to show the result. */
async function settle(late: () => void) {
  await act(async () => {
    late();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function click(name: string) {
  fireEvent.click(await screen.findByText(name));
}

async function signInAs(admin: 'A' | 'B') {
  signingInAs = admin;
  await click('Sign in');
  await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent(`${admin.toLowerCase()}@example.test`));
}

async function signOut() {
  await click('Sign out');
  await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('nobody'));
}

/** Signs in as B with a server that has not answered B yet, and opens the figures. */
async function openFiguresAsB() {
  shown.length = 0;
  figureRequest.mockReset().mockReturnValue(new Promise(() => {}));
  await signInAs('B');
  await click('See figures');
  await screen.findByTestId('figure');
}

async function openAsA() {
  window.history.pushState({}, '', '/forgot-password');
  render(<App />);
  await signInAs('A');
  await click('See figures');
}

describe('changing account on one tab', () => {
  beforeEach(() => {
    localStorage.clear();
    setAdminToken(null);
    shown.length = 0;
    figureRequest.mockReset().mockResolvedValue('figure of A');
  });

  it("does not show the last admin's figure after a sign-out, and asks the server again", async () => {
    await openAsA();
    await waitFor(() => expect(screen.getByTestId('figure')).toHaveTextContent('figure of A'));
    await click('Back');
    await signOut();

    await openFiguresAsB();

    expect(shown).not.toContain('figure of A');
    expect(figureRequest).toHaveBeenCalledTimes(1);
  });

  it("does not show the last admin's figure after an idle sign-out", async () => {
    await openAsA();
    await waitFor(() => expect(screen.getByTestId('figure')).toHaveTextContent('figure of A'));
    await click('Back');
    await screen.findByTestId('who');
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now() - IDLE_LIMIT_MS - 1_000));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screen.getByTestId('who')).toHaveTextContent('nobody'));
    // Someone is at the keyboard again, or the next session would itself count as idle.
    fireEvent.mouseDown(document.body);

    await openFiguresAsB();

    expect(shown).not.toContain('figure of A');
  });

  it("does not show the last admin's figure when someone else signs in without a sign-out", async () => {
    await openAsA();
    await waitFor(() => expect(screen.getByTestId('figure')).toHaveTextContent('figure of A'));
    await click('Back');

    await openFiguresAsB();

    expect(shown).not.toContain('figure of A');
  });

  it('does not show the figure of an admin restored on load whose email was not stored', async () => {
    vi.mocked(authApi.refresh).mockResolvedValueOnce({ token: 'token-restored', refreshToken: 'unused-by-web' });
    window.history.pushState({}, '', '/reset-password');
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('figure')).toHaveTextContent('figure of A'));
    await click('Back');

    await openFiguresAsB();

    expect(shown).not.toContain('figure of A');
  });

  it('drops an answer that was still on its way at sign-out', async () => {
    let answerA: (value: string) => void = () => {};
    figureRequest.mockReset().mockReturnValue(new Promise<string>((resolve) => { answerA = resolve; }));
    await openAsA();
    await screen.findByTestId('figure');
    await click('Back');
    await signOut();

    await openFiguresAsB();
    await settle(() => answerA('figure of A'));

    expect(shown).not.toContain('figure of A');
  });

  it('drops a saved answer that a screen stores itself after sign-out', async () => {
    await openAsA();
    await click('Save something');
    const storeLate = answerLate;
    await click('Back');
    await signOut();

    await openFiguresAsB();
    await settle(() => storeLate('figure of A'));

    expect(shown).not.toContain('figure of A');
  });

  it('keeps what was loaded while the same admin stays signed in', async () => {
    await openAsA();
    await waitFor(() => expect(screen.getByTestId('figure')).toHaveTextContent('figure of A'));
    await click('Back');
    await click('See figures');

    expect(await screen.findByTestId('figure')).toHaveTextContent('figure of A');
    expect(figureRequest).toHaveBeenCalledTimes(1);
  });
});
