import { Link } from 'react-router-dom';
import { LogoCredit } from '../../../components/LogoCredit';
import { APP_STORE_URL } from '../../../lib/openInApp';
import { playQrPath, playStoreLink } from '../../../lib/playStoreLink';
import appStoreBadge from '../../../assets/landing/app-store-badge.svg';
import appStoreQr from '../../../assets/landing/app-store-qr.svg';
import googlePlayBadge from '../../../assets/landing/google-play-badge.png';
import { everywhere, footer } from '../landing-config';
import { Logo } from '../Nav';
import { COLUMNS, InstagramIcon } from '../SiteFooter';

/** This page has one section for trust and security, so the old "Security" address goes there. */
const hrefHere = (href: string) => (href === '#security' ? '#trust' : href);

/**
 * The footer of the new home page: everything SiteFooter.tsx carries, on paper, so the page ends
 * light after the ending section. The link labels come from SiteFooter's own list, so they are
 * written once. The one addition is the sentence saying where the app is, above the store badges:
 * it is all that is kept of the old "Every device" section.
 *
 * The rules for the store badges and the codes are SiteFooter's and apply here unchanged (read its
 * comment before touching them): the badges are the stores' own artwork and are only scaled in
 * proportion, both at the same visible height; Google's file carries clear space that the layout
 * trims; a code never drops below 128px and is hidden on a phone, which cannot scan its own screen.
 */
export function HomeFooter() {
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
            {/* Lazy: these are the page's only pictures and its last content. Without it the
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
                    {href.startsWith('#') ? <a href={hrefHere(href)}>{label}</a> : <Link to={href}>{label}</Link>}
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
