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
 * The sign-in page's main heading on phones and tablets: "See where every rupee went." Its second
 * line passes four sample payments, each getting its category, and returns to the sentence itself.
 * It rests there for two seconds and plays again. Its looks and motion are in index.css
 * (`.rupee-headline`).
 *
 * The sentence is what rests there with no animation, so a browser that can't run it, or a person who
 * asked for less motion, sees just the sentence. Screen readers get it once, as plain text.
 */
export function RupeeHeadline({ className = '' }: { className?: string }) {
  return (
    <h1 className={`rupee-headline ${className}`}>
      <span className="sr-only">{hero.headlineAccent}</span>
      <span aria-hidden="true">
        <span className="block">{LEAD}</span>
        <span className="rupee-window">
          <span className="rupee-reel">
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
    </h1>
  );
}
