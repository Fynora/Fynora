import { useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { hero, importSection, trustStrip } from '../landing-config';
import { SkipButton, StepRail } from './controls';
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

/** How many lines a bar part's list of payments takes: its rows, and under Kept what was spent. */
const listLines = (part: number) => BAR_PARTS[part].rows.length + (BAR_PARTS[part].name === homeCopy.see.keptLabel ? 1 : 0);
/** The bar part with the longest list. */
const LONGEST_LIST = BAR_PARTS.reduce((longest, _, part) => (listLines(part) > listLines(longest) ? part : longest), 0);

/** A bar part's payments, and under Kept what was spent. */
function PartPayments({ part }: { part: number }) {
  return (
    <ul>
      {BAR_PARTS[part].rows.map((row) => (
        <li key={row} data-credit={SAMPLE_ROWS[row].amount > 0 ? '' : undefined}>
          {SAMPLE_ROWS[row].name}
          <b>{signedRupees(SAMPLE_ROWS[row].amount)}</b>
        </li>
      ))}
      {BAR_PARTS[part].name === homeCopy.see.keptLabel ? (
        <li>
          {homeCopy.see.spent}
          <b>{signedRupees(-TOTALS.spent)}</b>
        </li>
      ) : null}
    </ul>
  );
}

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
 *   data-dim     a row outside the pressed part   data-face  a row's face, which becomes its bar part
 *   data-screen  an unseen marker one screen tall   data-lifted  a row that stands off the paper
 *   data-detail-probe   an unseen copy of the longest list, for its height
 *   data-foot    the row at the foot of the stage
 *
 * And one mark the film sets and this component reads: `data-bar-live` on the stage, from the
 * moment the rows have become the bar and can be pressed.
 *
 * `film` says the film is on. Only then are the steps on one screen and is there anything to skip,
 * so only then are the rail and Skip drawn, in the foot row. The row itself is always on the page
 * (empty, and not drawn, on the plain page) so the film finds it when it starts. Skip is the last
 * control of the section: after a press, the next Tab is already in the section it went to.
 */
export function FilmSection({ film = false }: { film?: boolean }) {
  const [picked, setPicked] = useState<number | null>(null);
  /** Pressing the picked part again un-presses it, as `aria-pressed` tells a screen reader it will. */
  const pick = (part: number) => setPicked((now) => (now === part ? null : part));

  const pickFromStrip = (event: MouseEvent<HTMLDivElement>) => {
    const part = (event.target as Element).closest('[data-strip-part]');
    if (part) pick(Number(part.getAttribute('data-strip-part')));
  };

  // In the film the rows fly into the bar and are the bar, so a row is pressed as its part is.
  // The film marks the stage `data-bar-live` from that moment; before it, and on the plain page,
  // a row is a line of a statement and pressing it does nothing.
  const pickFromRows = (event: MouseEvent<HTMLDivElement>) => {
    if (!event.currentTarget.closest('[data-bar-live]')) return;
    const row = (event.target as Element).closest('[data-row]');
    if (row) pick(PART_OF_ROW[Number(row.getAttribute('data-row'))]);
  };

  const keptAmount = rupees(TOTALS.kept);
  const keptSentence = homeCopy.see.kept(keptAmount, rupees(TOTALS.moneyIn));
  const keptAt = keptSentence.indexOf(keptAmount);

  return (
    <section id="film" className="hf-film">
      <div className="hf-stage" data-stage="">
        <div className="hf-scene hf-hero" data-scene="hero">
          {/* It can be given keyboard focus by script, and is not in the tab order: a press on the
              rail's first step, or on a link to the film, leaves the keyboard here (HomeFilm.tsx). */}
          <h1 tabIndex={-1}>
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
          {/* A table to a screen reader, so each amount and balance is read under its column's
              name. The statement draws no header row, so the names are for screen readers only. */}
          <div className="hf-rows" role="table" aria-label={homeCopy.sample.statement} onClick={pickFromRows}>
            <div className="hf-sr" role="row">
              {STATEMENT_LABELS.columns.map((name) => (
                <span key={name} role="columnheader">
                  {name}
                </span>
              ))}
            </div>
            {SAMPLE_ROWS.map((row, i) => (
              <div
                key={row.day}
                className="hf-row"
                role="row"
                data-row={i}
                data-credit={row.amount > 0 ? '' : undefined}
                data-held={i === HELD_ROW ? '' : undefined}
                data-lifted={row.lifted ? '' : undefined}
                data-dim={picked !== null && PART_OF_ROW[i] !== picked ? '' : undefined}
              >
                {/* What the film colours and stretches into a part of the bar. Not drawn on the
                    plain page, where the statement's own white is behind the row. */}
                <span className="hf-face" data-face="" aria-hidden="true" />
                <span role="cell" data-cell="date">
                  {rowDate(row.day)}
                </span>
                <span role="cell" data-cell="name">
                  {row.name}
                </span>
                <span role="cell" data-cell="amount">
                  {signedGrouped(row.amount)}
                </span>
                <span role="cell" data-cell="balance">
                  {grouped(TOTALS.balances[i])}
                </span>
                <span data-cell="tick" aria-hidden="true">
                  <Check size={17} />
                </span>
                <span role="cell" data-cell="tag" data-part={PART_OF_ROW[i]} data-text={TAG_TEXT[PART_OF_ROW[i]]}>
                  {row.category}
                </span>
                {i === HELD_ROW ? (
                  // Only the film shows this, while the row is held; until then nobody should hear it.
                  <span className="hf-miss" aria-hidden="true">
                    {homeCopy.check.notRead}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
          <div className="hf-sheet-foot">
            <b>{STATEMENT_LABELS.count(SAMPLE_ROWS.length)}</b>
            <b>
              {STATEMENT_LABELS.closing} {rupees(TOTALS.closing)}
            </b>
          </div>
        </div>

        <div className="hf-scene hf-step" data-scene="check" id="how">
          {/* As the headline: a link to this step leaves the keyboard here while the film is on. */}
          <h2 tabIndex={-1}>{importSection.titleLine2}</h2>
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
                  onClick={() => pick(i)}
                >
                  <i aria-hidden="true" />
                  <span>{part.name}</span> <b>{rupees(part.amount)}</b>
                </button>
              ))}
            </div>
          </div>
          <div className="hf-detail" data-detail="" aria-live="polite">
            {picked === null ? <p>{homeCopy.see.hint}</p> : <PartPayments part={picked} />}
          </div>
          {/* The film keeps room under the bar for whichever list is pressed. It cannot draw a
              list to measure it, so the longest one is here: never seen, never read out. */}
          <div className="hf-detail hf-detail-probe" data-detail-probe="" aria-hidden="true">
            <PartPayments part={LONGEST_LIST} />
          </div>
        </div>

        <div className="hf-foot" data-foot="">
          {film ? (
            <>
              <StepRail />
              <SkipButton to="categories" />
            </>
          ) : null}
        </div>
      </div>
      {/* One small viewport tall, by the stylesheet. The film reads the height of the screen here. */}
      <span className="hf-screen" data-screen="" aria-hidden="true" />
    </section>
  );
}
