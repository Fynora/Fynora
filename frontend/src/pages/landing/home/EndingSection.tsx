import { Link } from 'react-router-dom';
import { finalCta } from '../landing-config';
import { homeCopy } from './homeCopy';

/**
 * The last word and the last sign-up link. In the plain page it is a paper-coloured section; the
 * movement code later pins it and lets the paper flood in over the dark page (`data-flood`).
 */
export function EndingSection() {
  return (
    <section id="final" className="hf-final">
      <div className="hf-flood" data-flood="">
        <div className="hf-wrap">
          <h2>
            {finalCta.title} {finalCta.titleLine2}
          </h2>
          <p>{finalCta.footnote}</p>
          <Link to="/auth" className="hf-btn hf-btn-ink">
            {homeCopy.cta}
          </Link>
        </div>
      </div>
    </section>
  );
}
