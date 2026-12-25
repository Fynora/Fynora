// The wording that is new on the redesigned home page. Everything else the page says still comes
// from landing-config.ts, plans.ts and faq.ts. Each string here went through the four questions in
// docs/project-management/standards/marketing-claims-checklist.md (see "The home page film" there).
// It lives apart from landing-config.ts only while the old page still ships; the last step of the
// redesign merges it in.
export const homeCopy = {
  /** The one sign-up label the page uses, everywhere. */
  cta: 'Import a statement',
  nav: {
    features: 'Features',
    askFyn: 'Ask Fyn',
    trust: 'Trust',
    pricing: 'Pricing',
    faq: 'FAQ',
    signIn: 'Sign in',
    menu: 'Menu',
    main: 'Main',
    skipToContent: 'Skip to content',
  },
  billing: {
    name: 'Billing cycle',
    monthly: 'Monthly',
    yearly: 'Yearly',
    /** The percentage comes from `yearlySavingsPct` in plans.ts, never typed in. */
    save: (percent: number) => `Save ${percent}%`,
    inclGst: 'Incl. GST',
  },
  /** The four steps of the film, in order. */
  steps: ['Upload', 'Check', 'Sort', 'See'],
  check: {
    reading: 'Reading line by line',
    held: "One line doesn't add up. Held back.",
    matched: 'Everything matches',
    notRead: 'This line was not read',
  },
  // Not "every payment": what Fynora is not sure about waits for the visitor to sort.
  sortHeading: 'Then it sorts the payments.',
  counters: {
    rows: 'Rows checked',
    balance: 'Balance so far',
    sorted: 'Payments sorted',
    categories: 'Categories found',
    outOf: (count: string, total: string) => `${count} of ${total}`,
  },
  see: {
    kept: (kept: string, moneyIn: string) => `You kept ${kept} of the ${moneyIn} that came in.`,
    hint: 'Press a part of the bar to see its payments.',
    rest: 'The rest',
    keptLabel: 'Kept',
    spent: 'Spent',
  },
  remembers: {
    heading: 'Correct it once. It remembers.',
    changed: 'Changed by you, once',
    filled: 'Filled in by Fynora',
  },
  sample: { statement: 'Sample statement', answers: 'Sample answers', answersNote: 'Sample answers.' },
  /** Drawn on the Ask Fyn phone's screen, for the look of a chat only: its name, and its box to type in. */
  phone: { name: 'Ask Fyn', field: 'Ask about your money' },
  pricingHeading: 'Simple pricing. GST included.',
  skip: { label: 'Skip', name: 'Skip this part' },
  motion: { on: 'Motion on', off: 'Motion off', name: 'Motion' },
  /** Names read by screen readers for parts of the page that have no visible heading. */
  names: {
    rail: 'Jump to a step',
    bar: 'Where the money went',
    ask: 'Ask about your money',
    examples: 'Example questions',
    categories: 'Some of the categories',
  },
} as const;
