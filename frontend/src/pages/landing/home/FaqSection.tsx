import { faq } from '../landing-config';
import { SplitHeading } from './SplitHeading';

/**
 * The nine questions, each one a `details` element that is open in the markup: every answer is on
 * the page for a reader, a search engine and a visitor without scripts, and a visitor can still
 * fold away the ones they have read.
 */
export function FaqSection() {
  return (
    <section id="faq" className="hf-section hf-faq">
      <div className="hf-wrap">
        <SplitHeading>{faq.title}</SplitHeading>
        <div className="hf-faq-list">
          {faq.items.map(([question, answer]) => (
            <details key={question} open>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
