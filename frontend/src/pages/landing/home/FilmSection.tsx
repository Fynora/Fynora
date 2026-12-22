import { useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { hero, importSection, trustStrip } from '../landing-config';
import { homeCopy } from './homeCopy';
import {
  BAR_PARTS,
  DISTINCT_CATEGORIES,
  HELD_ROW,
  OPENING_BALANCE,
  PART_OF_ROW,
  SAMPLE_PERIOD,
  SAMPLE_ROWS,
  STATEMENT_LABELS,
  TAG_TEXT,
  TOTALS,
  grouped,
  rowDate,
  rupees,
  signedGrouped,
  signedRupees,
} from './sampleMonth';

/** The two lines under the buttons: one from each reviewed list, used whole. */
const ASSURANCES = [trustStrip[0], hero.assurances[2]];

/** The three Check states, each standing for one reviewed sentence, shown whole. */
const CHECK_STATES = [homeCopy.check.reading, homeCopy.check.held, homeCopy.check.matched].map((title, i) => ({
  title,
  body: importSection.proofs[i].body,
}));

const ROW_COUNT = String(SAMPLE_ROWS.length);
const ALL_ROWS = homeCopy.counters.outOf(ROW_COUNT, ROW_COUNT);

/**
 * The statement's story: upload, check, sort, see. This is the plain version, and it is the whole
 * story as ordinary page content: four blocks in order, every final number drawn here. The movement
 * code (motion/) later pins `data-stage` and moves what is already on the page; it creates no
 * element and writes no word, so every hook it needs is an attribute below:
 *
 *   data-scene   the four step blocks          data-sheet   the statement
 *   data-row     a statement row, by index     data-cell    a part of a row
 *   data-held    the row the Check step holds  data-counter a number the film counts up to
 *   data-bar     the money bar                 data-strip   its coloured strip
 *   data-part    a bar part, by index          data-detail  the list of a part's payments
 */
export function FilmSection() {
  const [picked, setPicked] = useState<number | null>(null);

  const pickFromStrip = (event: MouseEvent<HTMLDivElement>) => {
    const part = (event.target as Element).closest('[data-strip-part]');
    if (part) setPicked(Number(part.getAttribute('data-strip-part')));
  };

  const keptAmount = rupees(TOTALS.kept);
  const keptSentence = homeCopy.see.kept(keptAmount, rupees(TOTALS.moneyIn));
  const keptAt = keptSentence.indexOf(keptAmount);

  return (
    <section id="film" className="hf-film">
      <div className="hf-stage" data-stage="">
        <div className="hf-scene hf-hero" data-scene="hero">
          <h1>
            <span>{hero.headline}</span> <span>{hero.headlineAccent}</span>
          </h1>
          <p className="hf-lead">{hero.blurb}</p>
          <div className="hf-ctas">
            <Link to="/auth" className="hf-btn">
              {homeCopy.cta}
            </Link>
            <a href="#how" className="hf-btn hf-btn-quiet">
              {hero.secondaryCta}
            </a>
          </div>
          <ul className="hf-ticks">
            {ASSURANCES.map((line) => (
              <li key={line}>
                <Check size={16} aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
        </div>

        <div className="hf-sheet" data-sheet="">
          <div className="hf-sheet-head">
            <b>{homeCopy.sample.statement}</b>
            <span>{SAMPLE_PERIOD}</span>
          </div>
          <div className="hf-sheet-line">
            <span>{STATEMENT_LABELS.opening}</span>
            <span>{grouped(OPENING_BALANCE)}</span>
          </div>
          <ul className="hf-rows">
            {SAMPLE_ROWS.map((row, i) => (
              <li
                key={row.day}
                className="hf-row"
                data-row={i}
                data-credit={row.amount > 0 ? '' : undefined}
                data-held={i === HELD_ROW ? '' : undefined}
              >
                <span data-cell="date">{rowDate(row.day)}</span>
                <span data-cell="name">{row.name}</span>
                <span data-cell="amount">{signedGrouped(row.amount)}</span>
                <span data-cell="balance">{grouped(TOTALS.balances[i])}</span>
                <span data-cell="tick" aria-hidden="true">
                  <Check size={17} />
                </span>
                <span data-cell="tag" data-part={PART_OF_ROW[i]} data-text={TAG_TEXT[PART_OF_ROW[i]]}>
                  {row.category}
                </span>
                {i === HELD_ROW ? (
                  // Only the film shows this, while the row is held; until then nobody should hear it.
                  <span className="hf-miss" aria-hidden="true">
                    {homeCopy.check.notRead}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="hf-sheet-foot">
            <b>{STATEMENT_LABELS.count(SAMPLE_ROWS.length)}</b>
            <b>
              {STATEMENT_LABELS.closing} {rupees(TOTALS.closing)}
            </b>
          </div>
        </div>

        <div className="hf-scene hf-step" data-scene="check" id="how">
          <h2>{importSection.titleLine2}</h2>
          <div className="hf-states">
            {CHECK_STATES.map((state) => (
              <div key={state.title}>
                <h3>{state.title}</h3>
                <p>{state.body}</p>
              </div>
            ))}
          </div>
          <dl className="hf-meter">
            <div>
              <dt>{homeCopy.counters.rows}</dt>
              <dd data-counter="rows">{ALL_ROWS}</dd>
            </div>
            <div>
              <dt>{homeCopy.counters.balance}</dt>
              <dd data-counter="balance">{rupees(TOTALS.closing)}</dd>
            </div>
          </dl>
        </div>

        <div className="hf-scene hf-step" data-scene="sort">
          <h2>{homeCopy.sortHeading}</h2>
          <dl className="hf-meter">
            <div>
              <dt>{homeCopy.counters.sorted}</dt>
              <dd data-counter="sorted">{ALL_ROWS}</dd>
            </div>
            <div>
              <dt>{homeCopy.counters.categories}</dt>
              <dd data-counter="categories">{DISTINCT_CATEGORIES}</dd>
            </div>
          </dl>
        </div>

        <div className="hf-scene hf-step hf-see" data-scene="see">
          <h2>
            {keptSentence.slice(0, keptAt)}
            <span data-counter="kept">{keptAmount}</span>
            {keptSentence.slice(keptAt + keptAmount.length)}
          </h2>
          <div className="hf-bar" data-bar="" role="group" aria-label={homeCopy.names.bar}>
            {/* The strip is the picture; the buttons under it are the controls, each at least 44px
                tall however thin its stretch of the strip is. A click on the strip picks too. */}
            <div
              className="hf-strip"
              data-strip=""
              data-picked={picked === null ? undefined : ''}
              aria-hidden="true"
              onClick={pickFromStrip}
            >
              {BAR_PARTS.map((part, i) => (
                <i
                  key={part.name}
                  data-strip-part={i}
                  data-on={picked === i ? '' : undefined}
                  style={{ flexGrow: part.amount }}
                />
              ))}
            </div>
            <div className="hf-legend">
              {BAR_PARTS.map((part, i) => (
                <button
                  key={part.name}
                  type="button"
                  data-part={i}
                  aria-pressed={picked === i}
                  onClick={() => setPicked(i)}
                >
                  <i aria-hidden="true" />
                  <span>{part.name}</span> <b>{rupees(part.amount)}</b>
                </button>
              ))}
            </div>
          </div>
          <div className="hf-detail" data-detail="" aria-live="polite">
            {picked === null ? (
              <p>{homeCopy.see.hint}</p>
            ) : (
              <ul>
                {BAR_PARTS[picked].rows.map((row) => (
                  <li key={row} data-credit={SAMPLE_ROWS[row].amount > 0 ? '' : undefined}>
                    {SAMPLE_ROWS[row].name}
                    <b>{signedRupees(SAMPLE_ROWS[row].amount)}</b>
                  </li>
                ))}
                {BAR_PARTS[picked].name === homeCopy.see.keptLabel ? (
                  <li>
                    {homeCopy.see.spent}
                    <b>{signedRupees(-TOTALS.spent)}</b>
                  </li>
                ) : null}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
