import { Link } from 'react-router-dom';
import { Logo } from './Logo';
import { StoreLinks } from './StoreLinks';
import { everywhere, footer } from './landing-config';
import { LogoCredit } from '../../components/LogoCredit';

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

// "Security" goes to #trust: the page has one section for trust and security. "What it does" goes
// to the block that lists the features, as "Features" in the top bar does.
export const COLUMNS: { title: string; links: [string, string][] }[] = [
  { title: 'Product', links: [['How it works', '#how'], ['What it does', '#more-features'], ['Ask Fyn', '#ask-fyn'], ['Security', '#trust'], ['Pricing', '#pricing'], ['FAQ', '#faq'], ['Bank statements', '/banks']] },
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
 * "Every device" section. The badges and their QR codes are StoreLinks.tsx, which the header shows
 * too; what the codes encode and where the artwork comes from is written there.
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
            <StoreLinks placement="footer" />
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
