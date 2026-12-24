import { learning } from '../landing-config';
import { SkipButton } from './controls';
import { homeCopy } from './homeCopy';
import { MONTH_CARDS, RECURRING_CATEGORY, RECURRING_PAYEE, signedRupees } from './sampleMonth';
import { SplitHeading } from './SplitHeading';

/**
 * "Correct it once. It remembers." Six months of one payee: the customer sets its category in the
 * first month, and Fynora fills it in for the next five. The plain page shows the six cards as a
 * grid, already in that final state.
 *
 * With the film the part is pinned (`hf-pin`) and the cards slide past in a row, each category
 * filled in as its month comes (`data-months`, `data-month`; motion/sections.ts). `film` says the
 * film is on: only then is there a pinned part, and a Skip past it.
 */
export function RemembersSection({ film = false }: { film?: boolean }) {
  return (
    <section id="features" className="hf-section hf-remembers">
      <div className="hf-pin">
        <div className="hf-wrap">
          <SplitHeading>{homeCopy.remembers.heading}</SplitHeading>
          <p className="hf-lead">{learning.blurb}</p>
        </div>
        <div className="hf-months" data-months="">
          {MONTH_CARDS.map((card, i) => (
            <article key={card.month} className="hf-month" data-month={i}>
              <h3>{card.month}</h3>
              <div className="hf-month-key">
                <p className="hf-month-line">
                  <span>{RECURRING_PAYEE}</span>
                  <b>{signedRupees(-card.teaStall)}</b>
                </p>
                <p className="hf-month-category">{RECURRING_CATEGORY}</p>
                <p className="hf-month-note">{i === 0 ? homeCopy.remembers.changed : homeCopy.remembers.filled}</p>
              </div>
              <ul>
                {card.others.map(([name, amount]) => (
                  <li key={name}>
                    <span>{name}</span>
                    <b>{signedRupees(-amount)}</b>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        {film && <SkipButton to="ask-fyn" />}
      </div>
    </section>
  );
}
