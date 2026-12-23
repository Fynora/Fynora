import { Fragment } from 'react';
import { trust } from '../landing-config';
import { SplitHeading } from './SplitHeading';

/**
 * Three of the six reviewed promises, chosen by meaning: the original file stays yours, nobody
 * else sees your data, and you can take it out or delete it. They are picked by position so the
 * words are written once, in landing-config.ts; middleSections.test.tsx pins the three sentences,
 * so reordering that list cannot quietly swap in a different promise.
 */
const KEPT = [trust.always[2], trust.always[5], trust.always[4]];

/**
 * The reason, word by word. Each word is drawn in a box of its own with a real space between, so
 * the paragraph reads, wraps and is read out as one piece of ordinary text.
 */
const REASON = `${trust.whyLead} ${trust.whyBody}`.split(' ');

/**
 * What Fynora never does, and why. The section answers to two addresses: `#trust`, and `#security`,
 * which older links and the footer still use. With the film on, the movement code slides the five
 * lines in and strikes them through one by one as they cross the screen (`data-never`), and lights
 * the reason under them word by word; in the plain page the lines are already struck and the
 * reason is simply there.
 */
export function NeverSection() {
  return (
    <section id="trust" className="hf-section hf-never">
      <span id="security" />
      <div className="hf-wrap">
        <SplitHeading>{trust.title}</SplitHeading>
        <ul className="hf-never-list">
          {trust.never.map((line, i) => (
            <li key={line} data-never={i}>
              <span>{line}</span>
            </li>
          ))}
        </ul>
        <p className="hf-why">
          {REASON.map((word, i) => (
            // The words of the reason never change places: where one stands is what it is.
            <Fragment key={i}>
              {i > 0 && ' '}
              <span>{word}</span>
            </Fragment>
          ))}
        </p>
        <ul className="hf-keep">
          {KEPT.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
