import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import CookiePolicy from './CookiePolicy';

function policyText(): string {
  render(
    <MemoryRouter>
      <CookiePolicy />
    </MemoryRouter>
  );
  return document.body.textContent ?? '';
}

describe('Cookie Policy lists what loads from other companies', () => {
  // BankLogo and MerchantLogo load images from img.logo.dev in the browser by web address only (the
  // bank's own, or the server's `logoDomain` from MerchantBrands), whenever VITE_LOGODEV_TOKEN is set
  // (it is in production).
  it('names Logo.dev and what its requests carry', () => {
    const t = policyText();
    expect(t).toMatch(/bank and merchant logos\s+from Logo\.dev/i);
    expect(t).toMatch(/the request also names\s+the bank's or a well-known merchant's web address, and nothing from your\s+transactions/i);
  });
});

describe('Cookie Policy lists every cookie Fynora sets', () => {
  // KnownSignInBrowsers (backend) sets finora_known_browser next to the refresh cookie, so the page
  // must not still say "one cookie".
  it('names the sign-in cookie and the known-browser cookie, and no longer says there is one', () => {
    const t = policyText();
    expect(t).toMatch(/two cookies/i);
    expect(t).toMatch(/recognise a browser\s+you've already signed in on/i);
    expect(t).toMatch(/expires 30 days after you last signed in on that browser/i);
    expect(t).not.toMatch(/single cookie|one cookie|the one essential/i);
  });
});

describe('Cookie Policy says what sign-out clears', () => {
  // readNotifications.ts removes these at every sign-out.
  it('lists the notifications marked as read with what is cleared, not with what stays', () => {
    const t = policyText();
    const cleared = t.slice(t.indexOf('is cleared when you sign out'), t.indexOf('deliberately survives sign-out'));
    const stays = t.slice(t.indexOf('deliberately survives sign-out'), t.indexOf('No Advertising or Tracking Cookies'));
    expect(cleared).toMatch(/which notification messages you've marked as read/i);
    expect(stays).not.toMatch(/notification/i);
  });

  // lib/noticeQueue.ts and lib/dashboardQuickSort.ts are kept across sign-out, so a notice put off
  // yesterday is not first in line again for signing back in.
  it("lists the dashboard's notices with what stays", () => {
    const t = policyText();
    const stays = t.slice(t.indexOf('deliberately survives sign-out'), t.indexOf('No Advertising or Tracking Cookies'));
    expect(stays).toMatch(/which of the dashboard's notices you've been shown or put off, and on which days/i);
  });
});
