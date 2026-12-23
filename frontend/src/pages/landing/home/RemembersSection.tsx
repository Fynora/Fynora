import { learning } from '../landing-config';
import { homeCopy } from './homeCopy';
import { MONTH_CARDS, RECURRING_CATEGORY, RECURRING_PAYEE, signedRupees } from './sampleMonth';
import { SplitHeading } from './SplitHeading';

/**
 * "Correct it once. It remembers." Six months of one payee: the customer sets its category in the
 * first month, and Fynora fills it in for the next five. The plain page shows the six cards as a
 * grid, already in that final state; the movement code later slides them past (`data-months`,
 * `data-month`).
 */
export function RemembersSection() {
  return (
    <section id="features" className="hf-section">
      <div className="hf-wrap">
        <SplitHeading>{homeCopy.remembers.heading}</SplitHeading>
        <p className="hf-lead">{learning.blurb}</p>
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
      </div>
    </section>
  );
}
