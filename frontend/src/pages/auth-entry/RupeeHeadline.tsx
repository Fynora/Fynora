import { useEffect, useRef, useState } from 'react';
import { hero } from '../landing/landing-config';

// The first two words stay still; the rest is the line that changes.
const words = hero.headlineAccent.split(' ');
const LEAD = words.slice(0, 2).join(' ');
const ENDING = words.slice(2).join(' ');

// Sample payments, the ones the 3D statement lifts on computers (StatementScene.tsx).
const PAYMENTS = [
  { amount: '₹2,450', category: 'Shopping' },
  { amount: '₹860', category: 'Food' },
  { amount: '₹1,780', category: 'Utilities' },
  { amount: '₹649', category: 'Subscriptions' },
];

/**
 * The headline above the form on phones and tablets: "See where every rupee went." Its second line
 * passes four sample payments, each getting its category, and returns to the sentence itself.
 * It rests there for two seconds and plays again, until someone goes into a field: then it rolls to
 * the sentence and stays still, so nothing moves while they type. Its looks and motion are in
 * index.css (`.rupee-headline`).
 *
 * The sentence is what rests there with no animation, so a browser that can't run it, or a person who
 * asked for less motion, sees just the sentence. Screen readers get it once, as plain text. It is the
 * main heading on the sign-in page, and plain words where the form's own heading is (`as="p"`).
 */
export function RupeeHeadline({ as: Tag = 'h1', className = '' }: { as?: 'h1' | 'p'; className?: string }) {
  const reelRef = useRef<HTMLSpanElement>(null);
  const [still, setStill] = useState(false);

  useEffect(() => {
    if (still) return;
    function onFocusIn(event: FocusEvent) {
      if (!(event.target as Element).matches('input, textarea, select')) return;
      // Where it is now, read before the class takes the animation away.
      const from = reelRef.current && getComputedStyle(reelRef.current).transform;
      setStill(true);
      if (from && from !== 'none') {
        reelRef.current?.animate?.([{ transform: from }, { transform: 'none' }], { duration: 400, easing: 'cubic-bezier(0.2, 0, 0.2, 1)' });
      }
    }
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [still]);

  return (
    <Tag className={`rupee-headline ${still ? 'is-still' : ''} ${className}`}>
      <span className="sr-only">{hero.headlineAccent}</span>
      <span aria-hidden="true">
        <span className="block">{LEAD}</span>
        <span className="rupee-window">
          <span ref={reelRef} className="rupee-reel">
            <span className="rupee-line">{ENDING}</span>
            {PAYMENTS.map(({ amount, category }, i) => (
              <span key={category} className="rupee-line">
                {amount} went.<span className="rupee-tag" style={{ animationDelay: `${0.75 + i * 1.1}s` }}>{category}</span>
              </span>
            ))}
            <span className="rupee-line">{ENDING}</span>
          </span>
        </span>
      </span>
    </Tag>
  );
}
