import { useLocation } from 'react-router-dom';
import { Smartphone } from 'lucide-react';
import appStoreBadge from '../assets/landing/app-store-badge.svg';
import appStoreQr from '../assets/landing/app-store-qr.svg';
import googlePlayBadge from '../assets/landing/google-play-badge.png';
import { APP_STORE_URL } from '../lib/openInApp';
import { type PlayPlacement, playQrPath, playStoreLink } from '../lib/playStoreLink';
import { footer } from '../pages/landing/landing-config';

export const GET_THE_APP_TITLE = 'Get Fynora on Android and iPhone';
export const GET_THE_APP_TEXT = 'Fynora on your phone: import a statement and see where your money went.';
export const PLAY_BADGE_ALT = 'Get it on Google Play';
export const PLAY_QR_ALT = 'QR code that opens the Fynora app on Google Play';

/**
 * Google's own "Get it on Google Play" badge, linking to the listing with this page's install
 * referrer (lib/playStoreLink.ts).
 *
 * The artwork is the same file the landing footer uses (assets/landing/google-play-badge.png,
 * Google's en_badge_web_generic.png, unmodified). Google's badge rules: no recolouring, cropping or
 * redrawing, scaled only in proportion, and clear space around it of a quarter of its height. This
 * PNG carries that clear space as transparent padding (41 of its 646 px on each side), so here it
 * is kept, not trimmed with a negative margin as the footer does: at 155x60 the visible badge is
 * about 40px tall, Apple's and Google's comfortable on-screen size, with ~10px clear on every side.
 *
 * Sized and lazy: the width and height reserve its box before the file arrives (no layout shift),
 * and `loading="lazy"` keeps it from competing with the page's text for the first paint when it is
 * below the fold.
 */
export function PlayBadge({ placement, className = '' }: { placement: PlayPlacement; className?: string }) {
  const { pathname } = useLocation();
  return (
    <a
      href={playStoreLink(pathname, placement)}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-block shrink-0 ${className}`}
      data-play-link={placement}
    >
      <img src={googlePlayBadge} alt={PLAY_BADGE_ALT} width={155} height={60} loading="lazy" decoding="async" className="block" />
    </a>
  );
}

/**
 * The QR code for this page's Play link: a static SVG the build writes for every prerendered page
 * (scripts/prerender.mjs), encoding `playStoreLink(page, 'qr')`. Only from tablet width up: a phone
 * cannot scan its own screen. The white tile is the code's own quiet zone, which a scanner needs.
 */
export function PlayQr({ className = 'hidden md:block' }: { className?: string }) {
  const { pathname } = useLocation();
  return (
    <img
      src={playQrPath(pathname)}
      alt={PLAY_QR_ALT}
      width={128}
      height={128}
      loading="lazy"
      decoding="async"
      className={`${className} rounded-lg`}
    />
  );
}

/**
 * Apple's own "Download on the App Store" badge, linking to the listing. Same file as the landing
 * footer (assets/landing/app-store-badge.svg, Apple's black badge, unmodified), at Apple's on-screen
 * minimum height of 40px, which is also the visible height of the Play badge beside it. The link has
 * no referrer: Apple's campaign links need a provider token (see lib/inviteLink.ts).
 */
export function AppStoreBadge() {
  return (
    <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer" className="inline-block shrink-0">
      <img src={appStoreBadge} alt={footer.appStoreCta} width={120} height={40} loading="lazy" decoding="async" className="block" />
    </a>
  );
}

/**
 * Each store as one unit, its QR code over its own badge, so a code is never read as the other
 * store's. A phone cannot scan its own screen, so there each unit is just its badge. The negative
 * margin takes the Play badge's transparent padding out of the layout, so both visible badges line
 * up; the gaps keep the clear space both stores ask for.
 *
 * The App Store code is a static SVG that encodes APP_STORE_URL. If that URL changes, regenerate it
 * (see SiteFooter); scripts/playQr.test.ts fails until it matches.
 */
function StoreUnits({ placement, qrClassName = 'hidden md:block', withQr = true }: {
  placement: PlayPlacement;
  qrClassName?: string;
  withQr?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-5 gap-y-5">
      <div className="flex flex-col items-start gap-3">
        {withQr && <PlayQr className={qrClassName} />}
        <PlayBadge placement={placement} className="-m-[10px]" />
      </div>
      <div className="flex flex-col items-start gap-3">
        {withQr && (
          <img
            src={appStoreQr}
            alt={footer.appStoreQrAlt}
            width={128}
            height={128}
            loading="lazy"
            decoding="async"
            className={`${qrClassName} rounded-lg`}
          />
        )}
        <AppStoreBadge />
      </div>
    </div>
  );
}

/**
 * "Get Fynora on Android and iPhone", for the public pages built for search (bank pages, the
 * statement code glossary, Help answers, the converter). Never under /app or on the sign-in pages:
 * those do not use it. Three shapes:
 *
 *  - `compact`: one line and both badges, for right after a page's answer.
 *  - `full`: a card with both badges, their QR codes from tablet width up, and the trademark line.
 *  - `sidebar`: each QR code over its badge, for the bank pages' desktop sidebar.
 *
 * Every Play link carries the page's install referrer, with `placement` as utm_term.
 *
 * A labelled group, not an <aside>: a bank page shows two of these at any width, and two
 * complementary landmarks with the same name inside <main> fail axe's landmark-unique rule.
 */
export function GetTheApp({
  variant,
  placement,
  className = '',
  qrClassName,
}: {
  variant: 'compact' | 'full' | 'sidebar';
  placement: PlayPlacement;
  className?: string;
  /** Where the `full` card's QR codes show. Default: tablet width up. */
  qrClassName?: string;
}) {
  if (variant === 'sidebar') {
    return (
      <div role="group" aria-label={GET_THE_APP_TITLE} className={`bg-card border border-border rounded-xl p-4 ${className}`}>
        <p className="text-sm font-semibold text-ink mb-1">{GET_THE_APP_TITLE}</p>
        <p className="text-xs text-muted mb-3">Scan with your phone&apos;s camera.</p>
        <StoreUnits placement={placement} />
        <p className="text-[11px] text-muted leading-snug mt-3">{footer.trademark}</p>
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <div
        role="group"
        aria-label={GET_THE_APP_TITLE}
        className={`bg-card border border-border rounded-xl px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-3 ${className}`}
      >
        <p className="flex flex-1 min-w-[220px] items-center gap-2 text-sm text-ink">
          <Smartphone size={16} className="text-primary shrink-0" aria-hidden="true" />
          <span><span className="font-semibold">Fynora is on Android and iPhone.</span> Import statements from your phone.</span>
        </p>
        <StoreUnits placement={placement} withQr={false} />
      </div>
    );
  }

  return (
    <div role="group" aria-label={GET_THE_APP_TITLE} className={`bg-card border border-border rounded-xl p-6 ${className}`}>
      <div className="flex flex-wrap items-center gap-6">
        <div className="flex-1 min-w-[220px]">
          <p className="text-lg font-semibold text-ink mb-1">{GET_THE_APP_TITLE}</p>
          <p className="text-sm text-muted">{GET_THE_APP_TEXT}</p>
        </div>
        <StoreUnits placement={placement} qrClassName={qrClassName} />
      </div>
      <p className="text-[11px] text-muted leading-snug mt-4">{footer.trademark}</p>
    </div>
  );
}
