/**
 * The credit Logo.dev's free plan asks for: these words, linking to them, on a public page of the live
 * site. Their docs accept the website's credit for a mobile app too, so this one covers both.
 *
 * No `noreferrer` and no `nofollow`: Logo.dev confirms the credit by the address visitors arrive from. The
 * site's other outside links open a new tab and so carry `noreferrer`; this one stays in the same tab, as
 * in Logo.dev's own sample. Remove it only with a paid plan, or with the logos.
 */
export function LogoCredit({ className }: { className?: string }) {
  return (
    <a href="https://logo.dev" className={className}>
      Logos provided by Logo.dev
    </a>
  );
}
