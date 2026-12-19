import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SocialSignInButtons } from './SocialSignInButtons';
import { isGoogleLoginConfigured, loadGoogleIdentityServices } from '../lib/googleIdentity';
import { isAppleLoginConfigured, loadAppleIdServices } from '../lib/appleIdentity';

// Same wholesale-mock approach as GoogleSignInButton.test.tsx/AppleSignInButton.test.tsx, which
// cover each button's own wiring. This file only checks how the two sit together.
vi.mock('../lib/googleIdentity', () => ({
  isGoogleLoginConfigured: vi.fn(),
  loadGoogleIdentityServices: vi.fn(),
}));
vi.mock('../lib/appleIdentity', () => ({
  isAppleLoginConfigured: vi.fn(),
  loadAppleIdServices: vi.fn(),
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.mocked(isGoogleLoginConfigured).mockReturnValue(true);
  vi.mocked(isAppleLoginConfigured).mockReturnValue(true);
  // Never resolve: what matters here is the page before either script has loaded.
  vi.mocked(loadGoogleIdentityServices).mockReturnValue(new Promise(() => {}));
  vi.mocked(loadAppleIdServices).mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SocialSignInButtons', () => {
  it("holds Google's place above Apple's button before Google's script has loaded", () => {
    const { container } = render(
      <SocialSignInButtons googleText="signin_with" onGoogleCredential={vi.fn()} onAppleCredential={vi.fn()} onError={vi.fn()} />
    );

    const googleBox = container.querySelector('[aria-busy="true"]')!;
    const apple = screen.getByRole('button', { name: 'Sign in with Apple' });
    expect(googleBox).toHaveClass('h-8');
    expect(googleBox.compareDocumentPosition(apple) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("gives Apple's button the same height as the space held for Google's", () => {
    const { container } = render(
      <SocialSignInButtons googleText="signin_with" onGoogleCredential={vi.fn()} onAppleCredential={vi.fn()} onError={vi.fn()} />
    );

    const heights = (el: Element) => [...el.classList].filter((c) => /^(min-h|max-h|h|py|p)-/.test(c));
    const apple = screen.getByRole('button', { name: 'Sign in with Apple' });
    expect(heights(apple)).toEqual(heights(container.querySelector('[aria-busy]')!));
  });
});
