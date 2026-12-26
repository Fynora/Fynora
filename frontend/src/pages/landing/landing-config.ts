/**
 * Every word on the landing page, in one place.
 *
 * The point is that changing marketing copy should never mean opening component logic. A section
 * file decides how something looks; this file decides what it says. That split is what makes
 * localization, A/B variants and a non-engineer editing a headline all tractable -- and it means a
 * claim can be reviewed by reading one file instead of seventeen.
 *
 * Plans live separately in ./plans, because they carry a real invariant (only an available plan
 * may have a price) that the claims test enforces. Copy has no invariant; plans do.
 *
 * THE ONE RULE FOR EDITING THIS FILE: every sentence here is a public claim about a financial
 * product. Before changing one, run the four questions in
 * docs/project-management/standards/marketing-claims-checklist.md. `landing-claims.test.tsx` catches the mistakes
 * that can be caught mechanically; it cannot catch a sentence that is merely untrue.
 *
 * THE LEAD STORY is "statements read correctly": Fynora checks what it read against what the
 * statement itself says, holds back what it cannot verify, and lets the person confirm before
 * anything is saved. Every proof point for it below names the code that backs it in a comment, so
 * a reviewer can check the claim rather than trust it. Two things are deliberately NOT marketed:
 * investment tracking (a small side feature) and a bank feed through Account Aggregator (an FIU
 * must itself be regulated by RBI/SEBI/IRDAI/PFRDA, which Fynora is not -- do not promise it).
 */

export const hero = {
  headline: 'Upload a bank statement.',
  headlineAccent: 'See where every rupee went.',
  // "from Indian banks and credit cards" names no bank on purpose: the registry recognises many, but
  // recognised is not the same as "every layout parses", and per-bank coverage is not measured here.
  blurb: 'Fynora reads PDF and CSV statements from Indian banks and credit cards, checks its own work, and sorts your transactions.',
  // The one sign-up label, on the home page and on every bank page.
  primaryCta: 'Import a statement',
  secondaryCta: 'See how it works',
  // Each tick is checkable against code: the validators and TrustPredicate (imports/), the
  // confirm-before-save import session (ImportService.confirmSession), and the Free plan (plans.ts).
  assurances: [
    'Checks its reading against your statement',
    "Holds back what it can't read with confidence",
    'No transaction is added until you confirm',
    'Free to start',
  ],
};

/**
 * The biggest reason a visitor does not sign up is not price or features, it is "I am about to
 * upload my bank statement to a company I have never heard of", so the answer to that sits above
 * the fold rather than in section ten: the home page shows the first line here under its hero
 * (home/FilmSection.tsx), and the sign-in page repeats it (`signInAssurances`).
 */
export const trustStrip = [
  // Fynora never requests net-banking credentials (see the FAQ); the import path stores none.
  'Never asks for your bank password',
  // StatementImportController.downloadFile, scoped to the signed-in user.
  'Your original file stays yours to download',
  // DataPane "Export My Data" and account delete (POST /account/delete).
  'Export your data or delete your account, any time',
];

/**
 * The two ticks on the sign-in page (pages/auth-entry/AuthBrandPanel.tsx). Both are lines above,
 * repeated rather than reworded, so the claim is checked once; landing-config.test.ts fails if
 * either one stops matching.
 */
export const signInAssurances = [
  'No transaction is added until you confirm',
  'Never asks for your bank password',
];

/**
 * "Read correctly" is the lead story, so this section carries the proof rather than just the list of
 * accepted files. Evidence for each card:
 *   - checks its own work: BalanceChainValidator (running balance), the printed-vs-parsed count check
 *     in TrustPredicate, StatementTotalsValidator, CreditCardStatementTotalsValidator.
 *   - holds back what it cannot verify: TrustPredicate lists the conditions (a count mismatch, a
 *     confirmed dropped row, an impossible period, a systematic balance-chain break, column
 *     ambiguity, an unsure header, a corrupted description, or no check that could confirm the
 *     amounts) under which a statement is held for review by HeldStatementService instead of
 *     reaching the ledger.
 *   - confirm before saved: ImportController stages, then /csv/confirm or /pdf/confirm-multi.
 *     DuplicateDetector flags duplicate rows; Statement History shows "Duplicates flagged".
 *   - original file: Statement History "Download Original File".
 * Scanned (image-only) PDFs are NOT claimed: OCR exists but its accuracy on real scans is unmeasured.
 */
export const importSection = {
  titleLine2: 'We check it before you trust it.',
  blurb:
    'Fynora reads the statement, finds the accounts and sorts the transactions. Then, where the statement prints counts or balances, it compares its reading with them, so most reading problems are caught before they reach your numbers.',
  proofs: [
    {
      title: 'It checks its own work',
      body: "When the statement prints transaction counts or running balances, it compares what it read against them.",
    },
    {
      title: "It holds back what it can't verify",
      body: "If a transaction looks wrong or missing, we double-check the statement by hand before it can be imported. That can take up to 48 hours, and we'll notify you.",
    },
    {
      title: 'You confirm before anything is added',
      body: 'You see the rows Fynora read and confirm them. Rows you may already have are marked for you to keep or skip.',
    },
    {
      title: 'Your original file stays yours',
      body: 'The original is kept in Statement History, and you can download it again.',
    },
  ],
  // No credit-card line (owner decision 2026-09-21): a card statement prints its due date, limit and
  // total due by default, so reading them is not a differentiator worth a sentence. The extractors
  // exist (CreditCardSummaryExtractor, PaymentDueDateGridExtractor, CreditLimitGridExtractor).
};

// The section's heading is `home.remembers.heading`.
export const learning = {
  blurb: 'Fix a category once and Fynora uses your choice for that merchant next time, unless you change only that one transaction.',
  footnote: "Anything Fynora isn't sure about waits for you to sort.",
};

/**
 * Ask Fyn is live. The example prompts are the four real ones in FynWidget.tsx (one per chat tool:
 * GET_BALANCE, GET_RECENT_TRANSACTIONS_SUMMARY, GET_SPEND_BY_CATEGORY, GET_BUDGET_STATUS), so a
 * tap on the product always has a genuine capability behind it. "Can't change anything" matches the
 * read-only tool set and the privacy policy. Where a question goes (Anthropic's Claude) is NOT
 * repeated in this section (owner decision 2026-09-21); it stays in the FAQ answer "Does Fynora use
 * AI on my data?" and in the privacy policy, and landing-claims.test.tsx fails if the FAQ loses it.
 * The Free daily limit is an environment variable (FYN_FREE_DAILY_QUESTION_LIMIT, default 3), so the
 * page says "small daily limit" rather than a number that could drift from production.
 */
export const askFyn = {
  title: 'Ask about your own money.',
  blurb:
    "Ask Fyn about your balance, recent spending, spending in a category, or how a budget is going. It can read your numbers. It can't change anything in your account, and it is not a financial advisor.",
  examples: [
    "What's my balance?",
    'What did I spend this month?',
    'How much did I spend on Dining?',
    'How are my budgets doing?',
  ],
  points: [
    'Attach a screenshot and ask about it.',
    'Free plans have a small daily limit on questions. Plus has no daily limit, within fair use.',
  ],
};

export const trust = {
  title: 'What Fynora Will Never Do.',
  never: [
    'Sell your financial data',
    'Ask for your net-banking password',
    'Push loans or credit cards at you',
    'Recommend a product because someone paid us',
    'Hide why a category was chosen',
  ],
  // Specific commitments, each one backed by a code path, instead of the old absolute "Your data
  // stays yours". Cross-user learning exists (SharedCorpusService), so "never shown to other users"
  // is the promise that is both true and keepable; see the FAQ for exactly what is shared.
  always: [
    'You can see why a category was chosen',
    'No transaction is added until you confirm',
    'Your original file stays yours to download',
    'If a statement needs checking by hand, only authorized staff can open it, and each download is logged',
    'Export your data or delete your account from Settings, any time',
    'Your transactions and statements are never shown to other users',
  ],
  whyLead: "Because we don't make money selling financial products.",
  whyBody:
    'No commissions, no referral fees, no sponsored placements. Our success depends entirely on building software people trust, which only works if the advice was never for sale.',
};

/**
 * The one security sentence llms.txt carries (lib/llmsTxt.ts). Fynora never requests net-banking
 * credentials, and the import path stores none. Nothing here says "encrypted storage": statement
 * files are encrypted by the application, but the rest of the stored data is not, so that phrase
 * would claim more than is true.
 */
export const security = {
  blurb:
    'Uploading a statement is all Fynora needs. It never asks for your bank login.',
};

export const everywhere = {
  // The web app is responsive and runs anywhere. Both native apps are live. Android: checked
  // 2026-10-24, the Google Play listing answers 200 and is titled "Fynora - Apps on Google Play" (a
  // made-up package answers 404). iOS: checked 2026-11-09, an iTunes lookup for bundle id
  // com.fynora.app in the India store returns one result, "Fynora: Personal Finance" (its id is
  // APP_STORE_ID in lib/openInApp.ts, version 1.2.0, released 2026-11-05), and its India listing
  // page answers 200. The
  // US-storefront page of the same listing answers 404, so the iOS app is India-only. Update this
  // note, the footer's badges and this sentence together, never just one, and re-check both stores
  // before changing any of it.
  nativeNote:
    'The Fynora app is live on Google Play and the App Store, and Fynora runs in any up-to-date browser.',
};

export const faq = {
  title: 'Anything else?',
  items: [
    [
      'Is my financial data secure?',
      'Your Fynora password is hashed and never stored in readable form. We check your sign-in on every request. Your data is encrypted on its way between your device and Fynora, and a stored statement that was corrupted or swapped is detected rather than opened. We never sell your data.',
    ],
    [
      'Does Fynora connect to my bank account?',
      'No. Fynora works from the statements you upload and never asks for your net-banking password.',
    ],
    [
      'Which files can I upload?',
      'PDF and CSV. Password-protected PDFs work too: enter the password during upload and Fynora opens the file to read it. Fynora does not keep it unless you choose to save it so that statement can be refreshed without asking you again; if you do not, a later re-import will ask again.',
    ],
    [
      'Can I import several bank accounts?',
      'Yes. Savings accounts, credit cards and wallets. Each statement is matched to its account, and you confirm it before anything is added. One statement covering several accounts is split into them. The Free plan holds up to 2 accounts; Plus has no limit.',
    ],
    [
      "What happens if my statement can't be read?",
      "Where the statement prints its own transaction counts and balances, Fynora checks its reading against them. If something looks wrong or missing, or there is nothing to check the amounts against, we double-check the statement by hand before it can be imported. That can take up to 48 hours, and we'll notify you. Only authorized staff can open the original file to do this, and each download is logged.",
    ],
    [
      'How does categorization get better?',
      'Fix a category once and Fynora uses your choice for that merchant next time, unless you change only that one transaction. Anything Fynora is not sure about waits for you to sort. You can see why a category was chosen, and change it.',
    ],
    [
      "Does Fynora learn from other people's data?",
      'Only for payees Fynora identifies as businesses, and only after several separate people categorise the same payee the same way. What is shared is the payee ID, the category and a count. Your amounts, transaction dates and statements are never part of it, and your own corrections come first for your own account.',
    ],
    [
      'Does Fynora use AI on my data?',
      "Ask Fyn uses Claude, made by Anthropic, when you type a question or attach a screenshot. It sends your question or the text in your screenshot, not the image, along with the account details needed to answer. Questions you tap are answered without AI. The AI insights on the Insights page are written by Claude from your amounts and Fynora's built-in category names, never payee names or people's names. Importing a statement does not send it to any AI service. If AI features are on and you tap \"Sort with AI\" after an import, the text of each shop payment Fynora could not sort is sent to Claude. If you add a transaction by hand without choosing a category, the description you typed may be sent to Claude to help choose one.",
    ],
    [
      'Can I export or delete my data?',
      'Yes, both, from Settings. Export downloads a ZIP of your accounts, transactions, budgets, goals and original statements, with a list of what is included. Deletion is permanent: you confirm it with your password and a phone OTP, and you cannot cancel it once submitted.',
    ],
  ] as [string, string][],
};

export const finalCta = {
  title: 'Your next bank statement',
  titleLine2: "doesn't have to be another PDF.",
  footnote: 'Start on the Free plan. No credit card required.',
};

export const footer = {
  mission: 'Helping people understand their finances with clarity, transparency and confidence.',
  principles: ['Built with transparency.', 'Designed for trust.', 'Made in India.'],
  tagline: 'Understand every rupee. Not just your balance.',
  instagram: 'https://www.instagram.com/fynora_technovation/',
  instagramHandle: '@fynora_technovation',
  // Both apps are on their stores (verified live, see `everywhere` above). The badge texts are
  // the stores' own wording and double as the links' accessible names.
  appLabel: 'Get the app',
  playStoreCta: 'Get it on Google Play',
  appStoreCta: 'Download on the App Store',
  playQrAlt: 'QR code that opens the Fynora app on Google Play',
  appStoreQrAlt: 'QR code that opens the Fynora app on the App Store',
  // Each store's required credit line. Apple's wording is its international form ("is a
  // trademark of Apple Inc.", the US-only form says "service mark"): this site is for India.
  trademark:
    'Google Play and the Google Play logo are trademarks of Google LLC. App Store is a trademark of Apple Inc.',
};

/**
 * The wording that belongs to the home page's film and its controls: step names, counters, the
 * drawn phone, the names screen readers hear. Each string went through the four questions in
 * docs/project-management/standards/marketing-claims-checklist.md (see "The home page film" there).
 * The page's one sign-up label is `hero.primaryCta`, shared with the bank pages.
 */
export const home = {
  nav: {
    features: 'Features',
    askFyn: 'Ask Fyn',
    trust: 'Trust',
    pricing: 'Pricing',
    faq: 'FAQ',
    signIn: 'Sign in',
    // Above the two store codes that "Get the app" opens in the bar (its label is `footer.appLabel`).
    scanHint: 'Scan with your phone camera',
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
  /**
   * The block the "Features" link opens: what else the product does once the statements are in.
   * Each sentence says what its screen in the app shows, and was taken through the four questions
   * (see "The features block" in the marketing claims checklist). Left out on purpose: investments
   * (not marketed on the public page, owner decision 2026-09-21), the year in review (the web app's
   * menu has no way in to it) and anything only the paid plan has.
   */
  more: {
    heading: 'More than a sorted statement.',
    lead: 'Here is what else you can do once your statements are in.',
    tiles: [
      { id: 'people', name: 'People', line: 'Fynora finds the people in your payments and shows who owes you and whom you owe.' },
      { id: 'budgets', name: 'Budgets', line: 'Set a monthly limit for a category. See which are on track and which are heading over.' },
      { id: 'goals', name: 'Goals', line: 'Set a target, add what you have saved, and see how far along you are.' },
      { id: 'reports', name: 'Reports', line: 'Where your money went, one month at a time.' },
      { id: 'insights', name: 'Insights', line: 'One month in a sentence, what is worth a second look, and what is still to go out.' },
      { id: 'events', name: 'Trips and events', line: "Group a trip's payments to see what it cost and who owes you." },
      { id: 'converter', name: 'Statement to Excel', line: 'Turn a statement PDF into an Excel or CSV file. Free, and it needs no account.' },
    ],
    converterLink: 'Open the statement converter',
    // Under the block: the rows drawn in the People and Budgets tiles (sampleMonth.ts) are invented.
    sampleNote: 'Sample figures.',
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
