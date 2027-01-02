import { BrowserRouter, Routes, Route, useLocation, Navigate } from 'react-router-dom';
import { lazy, Suspense, useCallback, useState, type ReactNode } from 'react';
import { AuthProvider } from './context/AuthContext';
import { AccountQueryProvider } from './context/AccountQueryProvider';
import { ThemeProvider } from './context/ThemeContext';
import { OnboardingUIProvider } from './onboarding/OnboardingUIContext';
import { IdleSignOut } from './components/IdleSignOut';
import { PassNotice, PassProvider } from './sealed-pass/PassProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EntryOpening } from './components/EntryOpening';
import { PageLoading } from './components/PageLoading';
import { ScrollToTop } from './components/ScrollToTop';
import { FynPanel } from './components/fyn/FynPanel';
import { FynProvider } from './components/fyn/FynProvider';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { OfferPopup, OfferPopupBoundary } from './components/OfferPopup';
import { GiftLetter } from './components/GiftLetter';
import { OpenInAppBanner } from './components/OpenInAppBanner';
import { RedirectKeepingQuery } from './components/RedirectKeepingQuery';
import { GMAIL_SYNC_UI_ENABLED } from './lib/features';
import { useDocumentTitle } from './hooks/useDocumentTitle';
// Landing stays eagerly imported: it is the first paint for an unauthenticated visitor, so making
// it lazy would ADD a round trip to the most common entry point rather than removing one.
import Landing from './pages/Landing';

// Everything else is route-split. Measured from the pre-split bundle's sourcemap, the two heaviest
// dependencies were chart.js (20.9% of source bytes) and firebase (~25%, counting @firebase/*) --
// and a visitor reading the landing page needs neither. chart.js is imported only by Dashboard and
// Investments, both authenticated; firebase is pulled in by lib/firebase.ts, which is a STATIC
// import, so the existing lazy getFirebaseAuth() deferred initialisation but never the download.
const Terms = lazy(() => import('./pages/Terms'));
const Privacy = lazy(() => import('./pages/Privacy'));
const CookiePolicy = lazy(() => import('./pages/CookiePolicy'));
const TrustSecurity = lazy(() => import('./pages/TrustSecurity'));
const DataPromise = lazy(() => import('./pages/DataPromise'));
const RefundPolicy = lazy(() => import('./pages/RefundPolicy'));
const ShippingPolicy = lazy(() => import('./pages/ShippingPolicy'));
const Contact = lazy(() => import('./pages/Contact'));
const About = lazy(() => import('./pages/About'));
const Careers = lazy(() => import('./pages/Careers'));
const Help = lazy(() => import('./pages/Help'));
const HelpArticle = lazy(() => import('./pages/HelpArticle'));
const Banks = lazy(() => import('./pages/Banks'));
const BankPage = lazy(() => import('./pages/BankPage'));
const StatementCodeIndex = lazy(() => import('./pages/StatementCodeIndex'));
const StatementCodePage = lazy(() => import('./pages/StatementCodePage'));
const NotFound = lazy(() => import('./pages/NotFound'));
const AuthEntry = lazy(() => import('./pages/AuthEntry'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
// Gate 2b spec §7: public, no sign-in -- a code from the phone and one file.
const SendStatement = lazy(() => import('./pages/SendStatement'));
const StatementConverter = lazy(() => import('./pages/StatementConverter'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const VerifyPhone = lazy(() => import('./pages/VerifyPhone'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const FinancialMemory = lazy(() => import('./pages/FinancialMemory'));
const Ledger = lazy(() => import('./pages/Ledger'));
const Import = lazy(() => import('./pages/Import'));
const ImportDetail = lazy(() => import('./pages/ImportDetail'));
const StatementHistory = lazy(() => import('./pages/StatementHistory'));
const Budgets = lazy(() => import('./pages/Budgets'));
const Goals = lazy(() => import('./pages/Goals'));
const Timeline = lazy(() => import('./pages/Timeline'));
const Wrapped = lazy(() => import('./pages/Wrapped'));
const Investments = lazy(() => import('./pages/Investments'));
const Reports = lazy(() => import('./pages/Reports'));
const MoneyReview = lazy(() => import('./pages/MoneyReview'));
const Person = lazy(() => import('./pages/Person'));
const People = lazy(() => import('./pages/People'));
const Events = lazy(() => import('./pages/Events'));
const EventPage = lazy(() => import('./pages/Event'));
const AdvancedReports = lazy(() => import('./pages/AdvancedReports'));
const Fyn = lazy(() => import('./pages/Fyn'));
const Insights = lazy(() => import('./pages/Insights'));
const Profile = lazy(() => import('./pages/Profile'));
const VerifyEmailChange = lazy(() => import('./pages/VerifyEmailChange'));
const Settings = lazy(() => import('./pages/Settings'));
const Billing = lazy(() => import('./pages/Billing'));
const Pass = lazy(() => import('./pages/Pass'));
const Referrals = lazy(() => import('./pages/Referrals'));
const PassAnswer = lazy(() => import('./pages/PassAnswer'));
const SupportTickets = lazy(() => import('./pages/SupportTickets'));
const SupportTicketDetail = lazy(() => import('./pages/SupportTicketDetail'));
const GmailReview = lazy(() => import('./pages/GmailReview'));
const AccountAggregatorConfirm = lazy(() => import('./pages/AccountAggregatorConfirm'));
const Accounts = lazy(() => import('./pages/Accounts'));

export function AppShell({ children }: { children: ReactNode }) {
  // The tab shows the product's name inside the app, not index.html's search-result title.
  useDocumentTitle('Fynora');
  const { pathname } = useLocation();
  // The dashboard, Insights, Ask Fyn, Statement History, Import, Transactions and Accounts. Routes match in any letter case, with or without the last slash.
  const glass = /^\/app(\/insights|\/fyn|\/statements|\/import|\/transactions|\/accounts)?\/?$/i.test(pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  // Any route change closes the phone menu, the browser's back button included.
  const [menuPathname, setMenuPathname] = useState(pathname);
  if (menuPathname !== pathname) {
    setMenuPathname(pathname);
    setMenuOpen(false);
  }
  return (
    <div className={`min-h-screen bg-bg flex${glass ? ' glass-page' : ''}`}>
      {glass && <div aria-hidden="true" className="glass-backdrop" />}
      <Sidebar drawerOpen={menuOpen} onDrawerClose={closeMenu} />
      {/* min-w-0: a flex item will not shrink below its content by default, so one wide table would
          push the whole page past the window instead of scrolling inside its own card. */}
      <main className="flex-1 min-w-0 p-8 max-w-[1600px] max-lg:p-4">
        <TopBar glass={glass} onOpenMenu={() => setMenuOpen(true)} />
        <PassNotice />
        {/* Inside the shell, not around it: a page that throws is contained to the content area
            while the sidebar and top bar keep rendering, so the user can navigate away instead of
            being stranded. This is the boundary that does the real work -- see the outer one in
            App() for why there are two. */}
        <ErrorBoundary context="app-route">
          {/* Inside the shell alongside the error boundary, and for the same reason: while a route
              chunk downloads, the sidebar and top bar keep rendering, so a slow connection shows a
              loading app rather than a blank page. A blank page is the exact failure c33a859
              fixed, and lazy routes are the easiest way to reintroduce it. */}
          <Suspense fallback={<PageLoading />}>{children}</Suspense>
        </ErrorBoundary>
        {/* Its own boundary: an offer announcement must never take the page down with it. */}
        <OfferPopupBoundary>
          <OfferPopup />
        </OfferPopupBoundary>
        <OfferPopupBoundary>
          <GiftLetter />
        </OfferPopupBoundary>
      </main>
      <OfferPopupBoundary>
        <FynPanel />
      </OfferPopupBoundary>
    </div>
  );
}

function Protected({ children }: { children: ReactNode }) {
  return (
    <ProtectedRoute>
      <FynProvider>
        <AppShell>{children}</AppShell>
      </FynProvider>
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <ThemeProvider>
    <AuthProvider>
    <AccountQueryProvider>
    <PassProvider>
    <IdleSignOut>
    <OnboardingUIProvider>
      {/* No `future` prop since the v7 upgrade: v7_startTransition and v7_relativeSplatPath were
          opt-in flags for exactly this migration and are now the only behaviour, so v7 removed the
          prop entirely. Opting into them early is what made this upgrade small.

          The other v7 change visible across this codebase: useNavigate()'s returned function now
          returns a Promise (it awaits loaders on a data router). Every navigate() call here is
          fire-and-forget, so they read `void navigate(...)` -- that is not decoration, it is
          @typescript-eslint/no-floating-promises being satisfied deliberately rather than
          suppressed. The rule flagged all 14 call sites across both web apps the moment the
          upgrade landed, which is the entire reason lint was wired into CI first. */}
      <BrowserRouter>
        {/* Before <Routes>, so a page that goes to one of its own sections does it after this. */}
        <ScrollToTop />
        {/* The outer of two boundaries, and the lesser one. Authenticated pages are caught by
            AppShell's inner boundary first (React unwinds to the nearest one), which is what keeps
            the navigation chrome alive. This one exists for the marketing and auth pages, which
            render standalone with no chrome to preserve -- there it is the difference between a
            recovery panel and the blank white page those routes would otherwise show. */}
        <ErrorBoundary context="root">
        {/* Android phone browsers only; on unless VITE_OPEN_IN_APP_ANDROID is "false". See lib/openInApp.ts. */}
        <OpenInAppBanner />
        {/* Covers the marketing and auth routes, which render standalone with no shell. */}
        <Suspense fallback={<PageLoading />}>
        <Routes>
          {/* Marketing site */}
          <Route path="/" element={<Landing />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/cookie-policy" element={<CookiePolicy />} />
          <Route path="/trust" element={<TrustSecurity />} />
          <Route path="/your-data" element={<DataPromise />} />
          <Route path="/refund-policy" element={<RefundPolicy />} />
          <Route path="/shipping-policy" element={<ShippingPolicy />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/about" element={<About />} />
          <Route path="/careers" element={<Careers />} />
          <Route path="/help" element={<Help />} />
          {/* One page per Help answer. Each is prerendered to dist/help/<slug>.html, so it needs no
              line in public/_redirects; an unknown slug has no file and gets the 404 page. */}
          <Route path="/help/:slug" element={<HelpArticle />} />
          {/* One page per bank statement (src/pages/bankPages.ts), each prerendered to
              dist/banks/<slug>.html like the Help answers; /banks is the hub that lists them. */}
          <Route path="/banks" element={<Banks />} />
          <Route path="/banks/:slug" element={<BankPage />} />
          {/* The bank statement code glossary: an index and one prerendered page per code. */}
          <Route path="/bank-statement-codes" element={<StatementCodeIndex />} />
          <Route path="/bank-statement-codes/:slug" element={<StatementCodePage />} />
          {/* A sealed pass a friend sent (?c=CODE). Prerendered to dist/pass.html, noindex. */}
          <Route path="/pass" element={<Pass />} />

          {/* Auth */}
          <Route path="/auth" element={<AuthEntry />} />
          {/* /login and /register no longer have their own pages -- AuthEntry (D-26 unified
              entry) absorbed both. Kept as redirects, not removed, so old bookmarks/emails/links
              still land somewhere real. The query string goes with them: a referral link is
              /register?ref=CODE, and AuthEntry reads `ref` from the address. */}
          <Route path="/login" element={<RedirectKeepingQuery to="/auth" />} />
          <Route path="/register" element={<RedirectKeepingQuery to="/auth" />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/send" element={<SendStatement />} />
          <Route path="/bank-statement-to-excel" element={<StatementConverter />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/verify-phone" element={<ProtectedRoute allowUnverified><VerifyPhone /></ProtectedRoute>} />
          <Route path="/email-change-verify" element={<ProtectedRoute><VerifyEmailChange /></ProtectedRoute>} />

          {/* App (authenticated) */}
          <Route path="/app" element={<Protected><Dashboard /></Protected>} />
          <Route path="/app/financial-memory" element={<Protected><FinancialMemory /></Protected>} />
          <Route path="/app/accounts" element={<Protected><Accounts /></Protected>} />
          <Route path="/app/transactions" element={<Protected><Ledger /></Protected>} />
          <Route path="/app/import" element={<Protected><Import /></Protected>} />
          {/* Premium Import Reliability v1, §3.2 -- the first :id-param route in this app.
              Deliberately flat (/app/imports/:jobId), matching every other route above rather
              than nesting under /app/import, since this is "look up one past import", a
              different concern from "start a new one". */}
          {/* The first-statement email's button. The phone app opens links under /app/imports but not
              /app/import, so the email uses this path and the web sends it on.
              Untracked: an emailed link enters from outside the app. */}
          <Route path="/app/imports/new" element={<Navigate to="/app/import" replace />} />
          {/* The phone app's quick-note link (its Back Tap shortcut; mobile/appLinks.config.js claims
              this path). A browser gets here only where the app is not installed. Typing a note is on
              the phone only, so the web shows the dashboard and not "Not found".
              Untracked: the link enters from outside the app. */}
          <Route path="/app/note" element={<Navigate to="/app" replace />} />
          <Route path="/app/imports/:jobId" element={<Protected><ImportDetail /></Protected>} />
          <Route path="/app/statements" element={<Protected><StatementHistory /></Protected>} />
          <Route path="/app/budgets" element={<Protected><Budgets /></Protected>} />
          <Route path="/app/goals" element={<Protected><Goals /></Protected>} />
          <Route path="/app/journey" element={<Protected><Timeline /></Protected>} />
          <Route path="/app/wrapped" element={<Protected><Wrapped /></Protected>} />
          <Route path="/app/investments" element={<Protected><Investments /></Protected>} />
          <Route path="/app/reports" element={<Protected><Reports /></Protected>} />
          <Route path="/app/money-review" element={<Protected><MoneyReview /></Protected>} />
          {/* Everyone the apps treat as a person (People list, 2026-12-06), from the sidebar. */}
          <Route path="/app/people" element={<Protected><People /></Protected>} />
          {/* One person, from the People list, Insights or the Ledger. */}
          <Route path="/app/people/:personKey" element={<Protected><Person /></Protected>} />
          {/* Trips and other events (people spec Part 16), from the People page. Not under /app/people/,
              which is a person's page by key. */}
          <Route path="/app/events" element={<Protected><Events /></Protected>} />
          <Route path="/app/events/:eventId" element={<Protected><EventPage /></Protected>} />
          <Route path="/app/reports/advanced" element={<Protected><AdvancedReports /></Protected>} />
          <Route path="/app/fyn" element={<Protected><Fyn /></Protected>} />
          <Route path="/app/insights" element={<Protected><Insights /></Protected>} />
          <Route path="/app/profile" element={<Protected><Profile /></Protected>} />
          <Route path="/app/settings" element={<Protected><Settings /></Protected>} />
          <Route path="/app/billing" element={<Protected><Billing /></Protected>} />
          <Route path="/app/referrals" element={<Protected><Referrals /></Protected>} />
          <Route path="/app/pass" element={<Protected><PassAnswer /></Protected>} />
          {/* Gmail sync is paused (lib/features.ts): no route, so the review page cannot be reached
              even by typing the URL. The lazy import above stays, so re-enabling is one constant. */}
          {GMAIL_SYNC_UI_ENABLED && (
            <Route path="/app/settings/gmail/review" element={<Protected><GmailReview /></Protected>} />
          )}
          <Route path="/app/settings/bank-sync/:linkId/confirm" element={<Protected><AccountAggregatorConfirm /></Protected>} />
          {/* Support, Help & Feedback v1, Phase 8. Deliberately under /app, not on the public
              /contact page -- see NewTicketModal's own doc for why ticket creation needs an
              authenticated caller and can't live on an unauthenticated marketing route. */}
          <Route path="/app/support" element={<Protected><SupportTickets /></Protected>} />
          <Route path="/app/support/:ticketId" element={<Protected><SupportTicketDetail /></Protected>} />

          {/* What an address with no route above shows. Without a catch-all, <Routes> rendered null:
              a blank white page for any typo'd URL or stale bookmark. It was then a redirect to
              "/", which the 2026-10-09 SEO audit flagged as a soft 404: a crawler following a dead
              link got the homepage, with a 200, at the dead URL. NotFound says what happened, keeps
              the URL the visitor typed (so it can be corrected), and carries a robots noindex meta.

              In production the visitor usually has this page before the bundle runs. The site is
              a Cloudflare Pages project, and the build's top-level 404.html (this same component,
              prerendered) is what Pages answers with, with HTTP 404, for a path that has no file
              and no rewrite in public/_redirects. This route is what React then mounts over it,
              and what a client-side navigation to a dead link shows. The other side of that rule:
              a NEW route outside /app needs a line in public/_redirects, or a direct visit to it
              gets that 404 too (scripts/spaShell.test.ts fails until it has one). See
              docs/operations/deployment/deployment-guide.md, "Which document a path gets".

              Nothing protected can land here: every /app route and the auth routes are matched
              above, and ProtectedRoute's redirects go to /auth and /verify-phone, which are real
              routes. App.test.tsx checks both. */}
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
        </ErrorBoundary>
        {/* Beside the routes, so it can start on the verify-phone page and end in the app. Outside the
            boundary, so a page that fails to open underneath does not cut it off. */}
        <EntryOpening />
      </BrowserRouter>
    </OnboardingUIProvider>
    </IdleSignOut>
    </PassProvider>
    </AccountQueryProvider>
    </AuthProvider>
    </ThemeProvider>
  );
}
