import { Fragment } from 'react';

/**
 * A section's heading with each word in a box of its own, so that the film can bring the words up
 * one after another when the heading is first seen (`data-split`; motion/sections.ts). On the plain
 * page the boxes do nothing: the heading reads and wraps as any other.
 *
 * The heading's name is the whole sentence. The boxes are hidden from a screen reader, which
 * would otherwise read the heading out one word at a time.
 */
export function SplitHeading({ children }: { children: string }) {
  const words = children.split(/\s+/).filter(Boolean);
  return (
    <h2 data-split="" aria-label={words.length > 0 ? words.join(' ') : undefined}>
      {words.map((word, i) => (
        // The words of a heading never change places: where one stands is what it is.
        <Fragment key={i}>
          {i > 0 && ' '}
          <span className="hf-w" aria-hidden="true">
            <span>{word}</span>
          </span>
        </Fragment>
      ))}
    </h2>
  );
}
