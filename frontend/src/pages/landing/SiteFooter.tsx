import { Link } from 'react-router-dom';
import { Logo } from './Logo';
import { everywhere, footer } from './landing-config';
import { LogoCredit } from '../../components/LogoCredit';
import { APP_STORE_URL } from '../../lib/openInApp';
import { playQrPath, playStoreLink } from '../../lib/playStoreLink';
import appStoreQr from '../../assets/landing/app-store-qr.svg';
import googlePlayBadge from '../../assets/landing/google-play-badge.png';
import appStoreBadge from '../../assets/landing/app-store-badge.svg';

// lucide-react dropped brand/logo icons (Instagram included) -- kept as an inline glyph rather
// than pulling in a whole icon-brand package for a single footer link.
function InstagramIcon({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

// "Security" goes to #trust: the page has one section for trust and security.
export const COLUMNS: { title: string; links: [string, string][] }[] = [
  { title: 'Product', links: [['How it works', '#how'], ['What it does', '#features'], ['Ask Fyn', '#ask-fyn'], ['Security', '#trust'], ['Pricing', '#pricing'], ['FAQ', '#faq'], ['Bank statements', '/banks']] },
  { title: 'Company', links: [['About', '/about'], ['Careers', '/careers'], ['Contact', '/contact'], ['Help Center', '/help']] },
  { title: 'Legal', links: [['Privacy Policy', '/privacy'], ['Terms of Service', '/terms'], ['Cookie Policy', '/cookie-policy'], ['Trust & Security', '/trust'], ['Your Data', '/your-data'], ['Refund Policy', '/refund-policy'], ['Shipping Policy', '/shipping-policy']] },
];

/**
 * The footer of the home page, on paper, so the page ends light after the ending section. Its
 * styles are in home/home.css (the `hf-footer` rules).
 *
 * The three lines under the mark are the page's argument compressed to six words, and they are
 * the last thing read.
 *
 * Instagram is the only social link, because it is the only account that exists. A row of icons
 * where most lead nowhere reads as abandoned; one that goes somebody real reads as a company.
 * `rel="noopener noreferrer"` on the external link is not optional -- `target="_blank"` without
 * it hands the opened tab a reference back to this one.
 *
 * The sentence above the store badges says where the app is. It is all that is kept of the old
 * "Every device" section. Both apps are on their stores (`everywhere` in landing-config.ts says
 * so); a store that has no listing gets no badge here.
 *
 * The Google Play badge and QR code carry the homepage's install referrer (lib/playStoreLink.ts,
 * utm_term "footer" and "qr"), so installs from here are counted apart from the other pages. The
 * Play QR code is built with the site (scripts/prerender.mjs writes /qr/play-home-home.svg from
 * playStoreLink), so it always matches the link. The App Store code is a static SVG
 * (assets/landing/app-store-qr.svg) that encodes APP_STORE_URL exactly. It was generated offline
 * with the `qrcode` package (error correction M, 4-module quiet zone) and checked by decoding the
 * rendered image. It does not follow the constant: if APP_STORE_URL ever changes, regenerate the
 * SVG for the new URL and decode it again before shipping, or the code will send people to a dead
 * listing.
 *
 * The badges are the stores' own artwork, unmodified: google-play-badge.png is Google's
 * en_badge_web_generic.png from play.google.com/intl/en_us/badges/, and app-store-badge.svg is
 * Apple's download-on-the-app-store.svg (black) from developer.apple.com/assets/elements/badges/.
 * If either is ever replaced, take the new file from the same place, never a stock-photo copy.
 */
export function SiteFooter() {
  return (
    <footer className="hf-footer">
      <div className="hf-wrap">
        <div className="hf-footer-top">
          <div className="hf-footer-brand">
            <Logo />
            <p className="hf-footer-mission">{footer.mission}</p>
            <div className="hf-footer-principles">
              {footer.principles.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
            <a
              className="hf-footer-social"
              href={footer.instagram}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${footer.instagramHandle}: Fynora on Instagram (opens in a new tab)`}
            >
              <InstagramIcon size={17} />
              {footer.instagramHandle}
            </a>

            <p className="hf-footer-title">{footer.appLabel}</p>
            <p className="hf-footer-note">{everywhere.nativeNote}</p>
            {/* Each store is one unit: its QR code with its own badge directly beneath, so the code
                and the badge it belongs to can never drift apart. A phone cannot scan its own
                screen, so the codes only appear from tablet width up; on a phone each unit is just
                its badge. Each white tile is its SVG's own quiet zone, which a scanner needs, so it
                is not cropped or tinted. Units wrap instead of shrinking where the column is
                narrow, so a code never drops below 128px. 128, not the 104 these first shipped at:
                the Play code carries an install referrer, a longer link and so a denser code
                (65 modules with its quiet zone), and at 104px a decoder failed to read it from a
                screenshot at 1x; at 128px it read every page's code. The App Store code matches it.

                Both badges are the stores' own artwork, shown unmodified: Google's and Apple's
                rules forbid redrawing, recoloring, cropping or distorting them, so they are only
                scaled in proportion. The two have different shapes (Google's is wider for its
                height: 3.36:1 against Apple's 2.99:1), so they cannot match in both dimensions
                without distorting one. Both are sized to the same visible HEIGHT, 40px (Apple's
                on-screen minimum; Google's is 28px), so their top and bottom edges line up; Google's
                comes out about 134px wide and Apple's 120px. Sid chose this over equal width.
                Google's PNG carries 41/646 of its width as transparent clear space on every side;
                a negative margin (`hf-play-badge`) removes it from the layout so the visible badge,
                not its padding, sits flush with the code above and with Apple's. Apple's SVG has
                none.

                Lazy: these are the page's only pictures and its last content. Without it the
                prerender asks the browser to fetch them before anything else on the page. */}
            <div className="hf-stores">
              <div>
                <img src={playQrPath('/')} alt={footer.playQrAlt} width={128} height={128} loading="lazy" />
                <a href={playStoreLink('/', 'footer')} target="_blank" rel="noopener noreferrer">
                  <img
                    className="hf-play-badge"
                    src={googlePlayBadge}
                    alt={footer.playStoreCta}
                    width={154}
                    height={60}
                    loading="lazy"
                  />
                </a>
              </div>
              <div>
                <img src={appStoreQr} alt={footer.appStoreQrAlt} width={128} height={128} loading="lazy" />
                <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">
                  <img src={appStoreBadge} alt={footer.appStoreCta} width={120} height={40} loading="lazy" />
                </a>
              </div>
            </div>
            <p className="hf-footer-small">{footer.trademark}</p>
          </div>

          {COLUMNS.map((column) => (
            <div key={column.title} className="hf-footer-column">
              <p className="hf-footer-title">{column.title}</p>
              <ul>
                {column.links.map(([label, href]) => (
                  <li key={label}>
                    {href.startsWith('#') ? <a href={href}>{label}</a> : <Link to={href}>{label}</Link>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="hf-footer-bottom">
          <p>© {new Date().getFullYear()} Fynora Technovation LLP. All rights reserved.</p>
          <LogoCredit />
          <p>{footer.tagline}</p>
        </div>
      </div>
    </footer>
  );
}
