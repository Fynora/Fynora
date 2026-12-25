import { useEffect, useRef } from 'react';
import { faq } from '../landing-config';
import { SplitHeading } from './SplitHeading';

/**
 * The nine questions, each one a `details` element that is closed until the visitor opens it:
 * the section is nine lines to look down, not nine paragraphs to scroll past. Every answer is in
 * the markup all the same, for a search engine and for a visitor without scripts, who opens them
 * as anyone does.
 *
 * A closed answer is not printed, so for a print they are all opened, and the ones the visitor
 * had left closed are closed again afterwards.
 */
export function FaqSection() {
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let opened: HTMLDetailsElement[] = [];
    const before = () => {
      const closed = [...(list.current?.querySelectorAll('details') ?? [])].filter((item) => !item.open);
      for (const item of closed) item.open = true;
      // Two prints in a row are told of by two "before"s: the first one's list is kept.
      opened = [...opened, ...closed];
    };
    const after = () => {
      for (const item of opened) item.open = false;
      opened = [];
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      after();
    };
  }, []);

  return (
    <section id="faq" className="hf-section hf-faq">
      <div className="hf-wrap">
        <SplitHeading>{faq.title}</SplitHeading>
        <div className="hf-faq-list" ref={list}>
          {faq.items.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
