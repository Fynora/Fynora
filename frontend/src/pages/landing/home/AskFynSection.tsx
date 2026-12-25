import { useState } from 'react';
import { askFyn, home } from '../landing-config';
import { SAMPLE_ANSWERS, rupees } from './sampleMonth';
import { SplitHeading } from './SplitHeading';

/** A sample answer's figure as it is shown: "₹1,900 left". */
const figure = (i: number) => `${rupees(SAMPLE_ANSWERS[i].amount)}${SAMPLE_ANSWERS[i].suffix}`;

/**
 * Ask Fyn: the four example questions, each with a sample answer worked out from the sample month.
 * There is one set of elements: the plain page shows them as a list of questions and answers, and
 * with the film the stylesheet shows the same elements as a chat in a phone (`data-question`,
 * `data-answer`): beside the questions on a wide screen, the newest answer under the earlier ones,
 * and with the questions inside it in one column, where the phone stays on the screen and each
 * question is asked as the visitor scrolls. What the chat needs
 * besides them is drawn here too and is nothing to a screen reader: the phone's frame with its
 * name and its box to type in, and (for the wide screen) each question said again above its
 * answer. None of it is shown on the plain page.
 * Pressing a question marks it and repeats its answer for a screen reader.
 */
export function AskFynSection() {
  const [asked, setAsked] = useState<number | null>(null);

  return (
    <section id="ask-fyn" className="hf-section">
      <div className="hf-wrap">
        <SplitHeading>{askFyn.title}</SplitHeading>
        <p className="hf-lead">{askFyn.blurb}</p>
        <div className="hf-questions" role="group" aria-label={home.names.examples}>
          <i className="hf-phone" aria-hidden="true">
            <b>{home.phone.name}</b>
            <span>{home.phone.field}</span>
          </i>
          {askFyn.examples.map((question, i) => (
            <div key={question} className="hf-question" data-asked={asked === i ? '' : undefined}>
              <button type="button" data-question={i} aria-pressed={asked === i} onClick={() => setAsked((now) => (now === i ? null : i))}>
                {question}
              </button>
              <p data-answer={i}>
                <span className="hf-me" aria-hidden="true">
                  {question}
                </span>
                <span className="hf-fyn">
                  <b>{figure(i)}</b>
                  <span>{SAMPLE_ANSWERS[i].line}</span>
                </span>
              </p>
            </div>
          ))}
        </div>
        <p className="hf-small">
          {home.sample.answersNote} {askFyn.points[1]}
        </p>
        <p className="hf-sr" aria-live="polite">
          {asked === null ? null : `${figure(asked)}. ${SAMPLE_ANSWERS[asked].line}`}
        </p>
      </div>
    </section>
  );
}
