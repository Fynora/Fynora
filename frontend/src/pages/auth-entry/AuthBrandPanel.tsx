import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { BrandMark } from '../../components/BrandMark';
import { hero, signInAssurances } from '../landing/landing-config';
import { RupeeHeadline } from './RupeeHeadline';
import { StatementScene } from './StatementScene';

/**
 * What stands beside the form: the home page's headline, two of its ticks, and a sample statement.
 * AuthBrandPanel is for computers (1024px and wider); AuthBrandStrip is the logo and a moving headline
 * above the form on anything narrower. Exactly one of the two is displayed at any width, so the page always
 * has one main heading. Where the form's own heading is the main one (AuthShell's formIsMain), both
 * headlines are plain words.
 *
 * Neither has a background of its own: the whole page is one surface in the person's own theme
 * (AuthShell.tsx). What they show never depends on the step or on the person signing in.
 */

export function BrandLink({ size, className }: { size: number; className: string }) {
  return (
    <Link
      to="/"
      className="flex items-center gap-2.5 w-fit rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink"
    >
      <BrandMark size={size} variant="auto" className="rounded-lg" />
      <span className={`font-display font-extrabold tracking-wide text-ink ${className}`}>FYNORA</span>
    </Link>
  );
}

export function AuthAssurances({ className = '' }: { className?: string }) {
  return (
    <ul className={`flex flex-col gap-2 text-sm ${className}`}>
      {signInAssurances.map((line) => (
        <li key={line} className="flex items-start gap-2">
          <Check size={15} className="shrink-0 mt-0.5 text-success" aria-hidden="true" />
          {line}
        </li>
      ))}
    </ul>
  );
}

interface HeadlineProps {
  headline?: 'heading' | 'text';
}

export function AuthBrandPanel({ headline = 'heading' }: HeadlineProps) {
  const Headline = headline === 'heading' ? 'h1' : 'p';
  return (
    // Spans the whole page, under the form's half, so the statement can reach past the middle. Its
    // words keep to the left half.
    <div className="hidden lg:block lg:col-start-1 lg:col-end-3 lg:row-start-1">
      {/* Stays in view while the long register form scrolls. The statement runs off the bottom of the
          window by design; the words need about 300px, so in a window shorter than 24rem (a computer
          zoomed far in) it scrolls away with the page instead. */}
      <div className="h-screen min-h-[24rem] overflow-hidden flex flex-col pt-8 [@media(min-height:24rem)]:sticky [@media(min-height:24rem)]:top-0">
        <div className="w-[52%] pl-14">
          <BrandLink size={36} className="text-xl" />

          {/* Level with the form's own heading, which starts at clamp(3rem, 14vh, 9rem); the logo and
              the space above it take the first 68px. */}
          <Headline className="mt-[max(1.5rem,calc(clamp(3rem,14vh,9rem)-68px))] font-display font-extrabold text-ink tracking-[-0.04em] leading-[1.08] text-[clamp(2rem,3.4vw,3.5rem)]">
            <span className="block">{hero.headline}</span>{' '}
            <span className="block">{hero.headlineAccent}</span>
          </Headline>

          <AuthAssurances className="mt-5 text-muted lg:flex-row lg:flex-wrap lg:gap-x-7" />
        </div>

        {/* The size leaves a gap before the form at every width: the form's left edge is at
            76% of the window less 200px, and the statement reaches about 52em. */}
        <StatementScene followsMouse className="flex-1 min-h-0 text-[clamp(9.5px,calc(1.42vw-4.6px),20px)]" />
      </div>
    </div>
  );
}

export function AuthBrandStrip({ headline = 'heading' }: HeadlineProps) {
  return (
    <div className="lg:hidden px-5 sm:px-8 pt-4">
      {/* As wide as the form under it, so their left edges line up on tablets. */}
      <div className="mx-auto max-w-[400px]">
        <BrandLink size={28} className="" />
        <RupeeHeadline as={headline === 'heading' ? 'h1' : 'p'} className="mt-2.5" />
      </div>
    </div>
  );
}
