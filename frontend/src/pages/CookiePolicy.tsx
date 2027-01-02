import { Link } from 'react-router-dom';
import { INLINE_LINK, PublicLayout, PublicSection } from '../components/PublicLayout';

export default function CookiePolicy() {
  return (
    <PublicLayout
      title="Cookie Policy"
      subtitle="Last updated: January 2027. What Fynora stores in your browser, and why — see also our Privacy Policy for how we handle your data more broadly."
    >
      <PublicSection title="Overview">
        <p>
          Fynora uses two cookies and a small amount of browser local storage, all strictly to make
          the web app work and keep your account secure — signing you in, recognising a browser
          you've signed in on before, remembering your theme, and similar. We do not use
          advertising cookies, tracking cookies, or any third-party analytics cookies, so there is
          nothing non-essential here that would require a cookie-consent banner.
        </p>
      </PublicSection>

      <PublicSection title="The Two Cookies We Set">
        <p>
          The first is a session refresh token, used to keep you signed in without
          asking for your password again on every visit. It is <code>HttpOnly</code> (invisible to
          any JavaScript, including Fynora's own), <code>Secure</code> (sent only over HTTPS), and
          <code> SameSite=Lax</code>, and it's scoped only to our authentication endpoints rather
          than the whole site. It's deleted when you sign out, and expires automatically after a
          period of inactivity — see the "Data Encryption & Security" section of our{' '}
          <Link to="/privacy" className={INLINE_LINK}>Privacy Policy</Link> for the
          exact session limits. Because this cookie is what keeps you signed in, blocking it in your
          browser will prevent Fynora from working.
        </p>
        <p>
          The second is a random code that lets us recognise a browser you've already signed in on,
          so we only send you a new-sign-in alert for a browser or device we haven't seen on your
          account in the last 30 days. The code itself contains nothing about you; we keep only a scrambled
          (hashed) copy of it, linked to your account. It has the same <code>HttpOnly</code>,{' '}
          <code>Secure</code> and <code>SameSite=Lax</code> settings, is scoped to the same
          authentication endpoints, stays after you sign out (so signing back in on the same browser
          doesn't trigger an email), and expires 30 days after you last signed in on that browser.
          If you block or clear it, Fynora still works; you'll just get a new-sign-in email each time
          you sign in. Neither cookie is "non-essential", so there's nothing to opt out of.
        </p>
      </PublicSection>

      <PublicSection title="Browser Local Storage">
        <p>
          Separately from those cookies, Fynora keeps a few small values in your browser's local
          storage — a mechanism similar to a cookie, but never sent to our servers automatically.
          None of it is ever shared with any third party, and all of it can be cleared at once from
          your browser's site-data settings for fynora.net.
        </p>
        <p>
          Some of it identifies your account and is cleared when you sign out, or when your session ends and
          you next open Fynora: your email address, display name, a few account-status flags (so the app doesn't flash a "loading" state
          you've already resolved, or ask you to re-verify something you've already done), and which
          notification messages you've marked as read (so they count as unread again the next time
          you sign in).
        </p>
        <p>
          If Fynora signs you out, a one-time message explaining why is kept until your next visit, shown
          once and then deleted.
        </p>
        <p>
          The rest deliberately stays after you sign out, so you aren't shown or asked the same thing
          again. None of it contains your email address:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>your light/dark theme, and whether the sidebar is collapsed;</li>
          <li>on the pricing page, which billing cycle you were about to choose;</li>
          <li>
            which of the dashboard's notices you've been shown or put off, and on which days; whether
            you've put off today's sorting questions; and whether you've opened Ask Fyn. These are
            kept under a short code worked out from your email address;
          </li>
          <li>
            which accounts you've answered or closed the "which bank?" question for, and which referral
            rewards you've been shown, by their internal IDs;
          </li>
          <li>
            which offer messages you've closed, and when; and whether you've closed the banner about
            our app; and
          </li>
          <li>
            the time you were last active, so we can sign you out after 15 minutes without activity.
          </li>
        </ul>
        <p>
          Four more values are kept in session storage, which your browser deletes when you close the
          tab: where your visit came from, as described in our Privacy Policy, when the page last
          reloaded itself to pick up a new version of Fynora, if you open a pass from a friend, its
          code until the pass is in your account, and, while you verify your mobile number, a
          reference to the last code we texted you with the last digits of your number, so reloading
          the page doesn't send you another text.
        </p>
      </PublicSection>

      <PublicSection title="No Advertising or Tracking Cookies">
        <p>
          Fynora does not run advertising pixels, and does not use Google Analytics, Meta Pixel, or
          any similar tracking or analytics cookie. We use Sentry for crash reporting. It receives a
          report when an error happens and, each time you open Fynora, a short signal that a visit has
          started (a new random ID, the time and the version of Fynora), so we can tell how many visits hit
          an error. Performance tracing and screen replay are both switched off in our configuration, and
          Sentry does not set a cookie or track you across visits.
        </p>
        <p>
          A few things on the site load from other companies' servers rather than ours: Cloudflare Web
          Analytics on every page, which counts page views and measures how fast pages load, without
          using cookies; the "Sign in with Google" and "Sign in with Apple"
          scripts on the sign-in and sign-up screens, and Google's again when a Google account
          re-confirms its identity (for example, before deleting the account); bank and merchant logos
          from Logo.dev, on pages that show your accounts or transactions, where the request also names
          the bank's or a well-known merchant's web address, and nothing from your transactions; Google's reCAPTCHA check, which stops automated requests, when
          we send a code to your phone; Cloudflare's security check on the free statement converter page;
          and Razorpay's checkout script, only when you start a payment. Loading them sends that company your IP address and
          browser details, and it may apply its own cookies to those requests under its own privacy
          policy. Fynora does not set, read, or receive any of those cookies. To make the Google button
          appear faster, every page also opens a connection to Google's sign-in server in advance; that
          connection reveals your IP address to Google but sends no request and no cookies until the
          button itself loads.
        </p>
      </PublicSection>

      <PublicSection title="Managing Cookies">
        <p>
          Because Fynora only sets the two essential cookies described above, there's no cookie
          preference center — turning cookies off entirely in your browser settings will sign you out
          and prevent you from signing back in, since keeping you signed in is the first cookie's
          job.
          Local storage can be cleared independently from your browser's site-data settings without
          affecting your account, though you'll lose the small conveniences described above (theme,
          sidebar state, and so on) until they're set again.
        </p>
      </PublicSection>

      <PublicSection title="Questions">
        <p>
          This page covers cookies and local storage specifically. For how Fynora handles your
          financial and personal data more broadly, see our{' '}
          <Link to="/privacy" className={INLINE_LINK}>Privacy Policy</Link>.
        </p>
      </PublicSection>
    </PublicLayout>
  );
}
