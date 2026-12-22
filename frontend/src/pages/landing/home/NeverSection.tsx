import { trust } from '../landing-config';

/**
 * Three of the six reviewed promises, chosen by meaning: the original file stays yours, nobody
 * else sees your data, and you can take it out or delete it. They are picked by position so the
 * words are written once, in landing-config.ts; middleSections.test.tsx pins the three sentences,
 * so reordering that list cannot quietly swap in a different promise.
 */
const KEPT = [trust.always[2], trust.always[5], trust.always[4]];

/**
 * What Fynora never does, and why. The section answers to two addresses: `#trust`, and `#security`,
 * which older links and the footer still use. The movement code later strikes the five lines
 * through one by one (`data-never`); in the plain page they are already struck.
 */
export function NeverSection() {
  return (
    <section id="trust" className="hf-section hf-never">
      <span id="security" />
      <div className="hf-wrap">
        <h2>{trust.title}</h2>
        <ul className="hf-never-list">
          {trust.never.map((line, i) => (
            <li key={line} data-never={i}>
              <span>{line}</span>
            </li>
          ))}
        </ul>
        <p className="hf-why">
          {trust.whyLead} {trust.whyBody}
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
