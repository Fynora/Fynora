import { Link } from 'react-router-dom';
import { finalCta } from '../landing-config';
import { homeCopy } from './homeCopy';
import { SplitHeading } from './SplitHeading';

/**
 * The last word and the last sign-up link. In the plain page it is a paper-coloured section. With
 * the film it is pinned, and the paper opens from a circle over the dark page (`data-flood`;
 * motion/sections.ts). Its heading is the late one: it comes up when the paper opens.
 */
export function EndingSection() {
  return (
    <section id="final" className="hf-final">
      <div className="hf-flood" data-flood="">
        <div className="hf-wrap">
          <SplitHeading late>{`${finalCta.title} ${finalCta.titleLine2}`}</SplitHeading>
          <p>{finalCta.footnote}</p>
          <Link to="/auth" className="hf-btn hf-btn-ink">
            {homeCopy.cta}
          </Link>
        </div>
      </div>
    </section>
  );
}
