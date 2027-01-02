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

describe('Cookie Policy matches what every page really loads', () => {
  // Cloudflare Pages adds the Web Analytics script (public/_headers allows it). The fonts are ours
  // (src/fonts.ts). Sentry's browser SDK sends a "session" message on each page load by default.
  it('names Web Analytics and the Sentry visit signal, and no longer says fonts come from Google', () => {
    const t = policyText().replace(/\s+/g, ' ');
    expect(t).toMatch(/Cloudflare Web Analytics on every page, which counts page views/);
    expect(t).toMatch(/each time you open Fynora, a short signal that a visit has started/);
    expect(t).not.toMatch(/fonts/i);
  });
});

describe('Cookie Policy lists the security checks that load from other companies', () => {
  // lib/phoneAuth.ts (Firebase's reCAPTCHA) and pages/converter/useTurnstile.ts.
  it("names Google's reCAPTCHA and Cloudflare's check, and when each loads", () => {
    const t = policyText().replace(/\s+/g, ' ');
    expect(t).toMatch(/Google's reCAPTCHA check, which stops automated requests, when we send a code to your phone/);
    expect(t).toMatch(/Cloudflare's security check on the free statement converter page/);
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
    const cleared = t.slice(t.indexOf('is cleared when you sign out'), t.indexOf('deliberately stays after you sign out'));
    const stays = t.slice(t.indexOf('deliberately stays after you sign out'), t.indexOf('No Advertising or Tracking Cookies'));
    expect(cleared).toMatch(/which notification messages you've marked as read/i);
    expect(stays).not.toMatch(/notification/i);
  });

  // lib/noticeQueue.ts and lib/dashboardQuickSort.ts are kept across sign-out, so a notice put off
  // yesterday is not first in line again for signing back in.
  it("lists the dashboard's notices with what stays", () => {
    const t = policyText();
    const stays = t.slice(t.indexOf('deliberately stays after you sign out'), t.indexOf('No Advertising or Tracking Cookies'));
    expect(stays).toMatch(/which of the dashboard's notices you've been shown or put off, and on which days/i);
  });

  // FynWidget, QuickSortCard, whichBankPrompt, Referrals, OfferPopup, OpenInAppBanner, idleSignOut,
  // signupAttribution and staleChunk each keep a value after sign-out or for the tab.
  it('lists every other value that stays, and says none holds the email address', () => {
    const t = policyText().replace(/\s+/g, ' ');
    const stays = t.slice(t.indexOf('deliberately stays after you sign out'), t.indexOf('No Advertising or Tracking Cookies'));
    for (const value of [/None of it contains your email address/, /put off today's sorting questions/, /opened Ask Fyn/,
      /short code worked out from your email address/, /"which bank\?" question/, /referral rewards you've been shown/,
      /offer messages you've closed, and when/, /closed the banner about our app/, /time you were last active/,
      /where your visit came from/, /when the page last reloaded itself/]) {
      expect(stays).toMatch(value);
    }
  });

  // lib/pendingPhoneCode.ts.
  it('lists the reference to the last code texted', () => {
    const t = policyText().replace(/\s+/g, ' ');
    expect(t).toMatch(/Four more values are kept in session storage/);
    expect(t).toMatch(/while you verify your mobile number, a reference to the last code we texted you with the last digits of your number/);
  });
});
