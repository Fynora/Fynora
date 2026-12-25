import { footer } from './landing-config';
import { APP_STORE_URL } from '../../lib/openInApp';
import { playQrPath, playStoreLink } from '../../lib/playStoreLink';
import appStoreQr from '../../assets/landing/app-store-qr.svg';
import googlePlayBadge from '../../assets/landing/google-play-badge.png';
import appStoreBadge from '../../assets/landing/app-store-badge.svg';

/**
 * The two stores the app is on, each as its badge, with its QR code above it where `codes` is on.
 * The home page shows it in three places: the footer, the "Get the app" panel of the bar, and the
 * phone menu (badges only). Both apps are on their stores (`everywhere` in landing-config.ts says
 * so); a store that has no listing gets no badge here. Its styles are the `hf-stores` rules in
 * home/home.css.
 *
 * `placement` says where on the page this copy sits. Google Play's badge carries it in the home
 * page's install referrer (lib/playStoreLink.ts, utm_term), so installs from the bar are counted
 * apart from the footer's. The Play QR code is the same file everywhere: the build writes one per
 * page (scripts/prerender.mjs writes /qr/play-home-home.svg from playStoreLink, utm_term "qr"), so
 * it always matches its link. The App Store code is a static SVG (assets/landing/app-store-qr.svg)
 * that encodes APP_STORE_URL exactly. It was generated offline with the `qrcode` package (error
 * correction M, 4-module quiet zone) and checked by decoding the rendered image. It does not follow
 * the constant: if APP_STORE_URL ever changes, regenerate the SVG for the new URL and decode it
 * again before shipping, or the code will send people to a dead listing.
 *
 * Each store is one unit: its QR code with its own badge directly beneath, so the code and the
 * badge it belongs to can never drift apart. A phone cannot scan its own screen, so the codes only
 * appear from tablet width up (home.css), and never in the phone menu (`codes` off). Each white
 * tile is its SVG's own quiet zone, which a scanner needs, so it is not cropped or tinted. Units
 * wrap instead of shrinking where the column is narrow, so a code never drops below 128px. 128, not
 * the 104 these first shipped at: the Play code carries an install referrer, a longer link and so a
 * denser code (65 modules with its quiet zone), and at 104px a decoder failed to read it from a
 * screenshot at 1x; at 128px it read every page's code. The App Store code matches it.
 *
 * The badges are the stores' own artwork, unmodified: google-play-badge.png is Google's
 * en_badge_web_generic.png from play.google.com/intl/en_us/badges/, and app-store-badge.svg is
 * Apple's download-on-the-app-store.svg (black) from developer.apple.com/assets/elements/badges/.
 * If either is ever replaced, take the new file from the same place, never a stock-photo copy.
 * Google's and Apple's rules forbid redrawing, recoloring, cropping or distorting them, so they are
 * only scaled in proportion. The two have different shapes (Google's is wider for its height:
 * 3.36:1 against Apple's 2.99:1), so they cannot match in both dimensions without distorting one.
 * Both are sized to the same visible HEIGHT, 40px (Apple's on-screen minimum; Google's is 28px), so
 * their top and bottom edges line up; Google's comes out about 134px wide and Apple's 120px. Sid
 * chose this over equal width. Google's PNG carries 41/646 of its width as transparent clear space
 * on every side; a negative margin (`hf-play-badge`) removes it from the layout so the visible
 * badge, not its padding, sits flush with the code above and with Apple's. Apple's SVG has none.
 *
 * Lazy: in the footer these are the page's last content, and in the bar and the menu they sit in a
 * closed `details`. Without it the prerender asks the browser to fetch them before anything else
 * on the page.
 *
 * `rel="noopener noreferrer"` on the links is not optional: `target="_blank"` without it hands the
 * opened tab a reference back to this one.
 */
export function StoreLinks({ placement, codes = true }: { placement: 'footer' | 'header'; codes?: boolean }) {
  return (
    <div className="hf-stores">
      <div>
        {codes ? <img src={playQrPath('/')} alt={footer.playQrAlt} width={128} height={128} loading="lazy" /> : null}
        <a href={playStoreLink('/', placement)} target="_blank" rel="noopener noreferrer">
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
        {codes ? <img src={appStoreQr} alt={footer.appStoreQrAlt} width={128} height={128} loading="lazy" /> : null}
        <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">
          <img src={appStoreBadge} alt={footer.appStoreCta} width={120} height={40} loading="lazy" />
        </a>
      </div>
    </div>
  );
}
