/**
 * Whether the page shows the film or stays the plain page, and why.
 *
 * The page always starts plain. The film takes over only when every condition here holds.
 */

/** Set to true to keep small touch screens on the plain page. */
export const PHONES_PLAIN: boolean = false;

/** Why the page is plain, in the order the reasons are looked at. */
export type PlainReason = 'reduced-motion' | 'motion-off' | 'no-fit' | 'scrolled' | 'unsupported' | 'phone';

export interface DecideInput {
  /** The device asks for less movement. */
  reducedMotion: boolean;
  /** The visitor switched movement off on this page. */
  motionOff: boolean;
  /** The size the film fits at, as found by the fit search. Nothing above 0 means it does not fit. */
  scale: number;
  /** How far down the page is, in px. */
  scrollY: number;
  /** What asked: the page's own first look, the visitor, or a change of the screen's size. */
  trigger: 'auto' | 'visitor' | 'resize';
  /** The browser has everything the film needs. */
  supported: boolean;
  smallTouchScreen: boolean;
}

export interface Decision {
  film: boolean;
  /** The first reason that applies, or null when the film runs. */
  reason: PlainReason | null;
  /**
   * Whether the film could run here at all: false when a reason stands that neither the visitor's
   * switch nor going back to the top would lift. A control that offers the film goes by this.
   */
  canRun: boolean;
}

/**
 * `scrolled` applies only to the page's own first look: a visitor who opens the page part-way down
 * (a link to a section, a reload) is not pulled into the film, but one who asks for it, or turns
 * their phone, gets it from wherever they are.
 */
export function decide(i: DecideInput, phonesPlain: boolean = PHONES_PLAIN): Decision {
  const noFit = !(i.scale > 0);
  const phone = phonesPlain && i.smallTouchScreen;
  const scrolled = i.trigger === 'auto' && i.scrollY >= 1;

  let reason: PlainReason | null = null;
  if (i.reducedMotion) reason = 'reduced-motion';
  else if (i.motionOff) reason = 'motion-off';
  else if (noFit) reason = 'no-fit';
  else if (scrolled) reason = 'scrolled';
  else if (!i.supported) reason = 'unsupported';
  else if (phone) reason = 'phone';

  return { film: reason === null, reason, canRun: !(i.reducedMotion || noFit || !i.supported || phone) };
}
