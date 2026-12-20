import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { AuthBrandPanel, AuthBrandStrip } from './AuthBrandPanel';

interface AuthShellProps {
  children: ReactNode;
  /**
   * For the forgot, reset and verification pages. The form's own heading is the page's main heading,
   * and phones show the logo alone above it: nobody on these has come to read about Fynora.
   */
  formIsMain?: boolean;
}

/** The surface shared by sign-in and the forgot, reset and verification pages. */
export function AuthShell({ children, formIsMain = false }: AuthShellProps) {
  return (
    // One background for the whole page. No overflow-hidden here: it would stop AuthBrandPanel from
    // staying in view while the long register form scrolls.
    <div className="auth-page min-h-screen bg-surface dark:bg-bg flex flex-col lg:grid lg:grid-cols-[52fr_48fr]">
      <AuthBrandPanel headline={formIsMain ? 'text' : 'heading'} />
      <AuthBrandStrip headline={!formIsMain} />

      {/* The form starts a fixed distance from the top on computers instead of being centred. The
          steps differ in height, so centring would move the heading on every step. It shares its
          grid row with AuthBrandPanel, which runs underneath. */}
      <main className={`relative z-10 flex-1 lg:col-start-2 lg:row-start-1 flex flex-col px-5 sm:px-8 pb-8 lg:pt-[clamp(3rem,14vh,9rem)] ${formIsMain ? 'pt-10' : 'pt-6'}`}>
        {children}

        <div className="mt-auto pt-8 flex flex-col items-center gap-4">
          <p className="text-xs text-muted flex items-center gap-2">
            <ShieldCheck size={13} className="shrink-0" aria-hidden="true" /> Statements are stored encrypted. Your data is never sold.
          </p>
          {/* These screens are the one place someone creating an account has no route to the legal
              pages at all -- PublicLayout (Terms.tsx/Privacy.tsx/About.tsx/...) carries this same
              copyright + link row, but they don't use PublicLayout (this is a focused sign-in
              layout, not a full content page), so nothing here ever inherited it. Same wording/order
              as PublicLayout's own footer, kept minimal (no Refunds/Shipping/Contact/About -- those
              make sense browsing the site, not on the two-field screen someone's using to sign up). */}
          <p className="text-2xs text-muted flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
            <span>© {new Date().getFullYear()} Fynora Technovation LLP</span>
            <Link to="/terms" className="hover:text-ink">Terms</Link>
            <Link to="/privacy" className="hover:text-ink">Privacy</Link>
            <Link to="/trust" className="hover:text-ink">Trust &amp; Security</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
