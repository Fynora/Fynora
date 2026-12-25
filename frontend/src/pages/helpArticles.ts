import { SUPPORT_EMAIL } from '../lib/contact';

/**
 * The Help Center's articles, in the order they are shown. In their own module (not Help.tsx) so
 * src/lib/structuredData.ts and the prerender can read them without importing a React component
 * and its icons.
 *
 * Every article is also a page of its own at /help/<slug> (HelpArticle.tsx), prerendered to
 * dist/help/<slug>.html with its own title, description, canonical and FAQPage markup, so a search
 * engine or an AI answer can quote and link one answer rather than a page of thirty-six. Adding an
 * article here adds it to /help, to its category filter, to the build and to the structured data at
 * once. It must also be added to public/sitemap.xml; seoFiles.test.tsx fails until it is.
 */
export interface HelpArticle {
  /**
   * The article's address, /help/<slug>. Lower-case words and hyphens. Once published, NEVER change
   * a slug: search results, AI answers and support replies link to it, and the old address would
   * become a 404.
   */
  slug: string;
  /**
   * Words a customer may type that the article itself does not use ("login" for "sign in"). Only
   * the Help Center's search reads them; they are never shown.
   */
  searchWords?: string;
  category: string;
  question: string;
  /** Leads with the direct answer, so the first sentence can be quoted on its own. */
  answer: string;
  /**
   * The page's meta description, for an answer outside the 70 to 160 characters a search result
   * shows (pageMeta.test.tsx enforces the range). Only a shortening of the answer itself: it must
   * say nothing the answer does not. Omitted when the answer already fits.
   */
  description?: string;
  /** Slugs of other articles worth reading next, beyond the ones in the same category. */
  related?: string[];
}

export const HELP_ARTICLES: HelpArticle[] = [
  { slug: 'what-is-fynora', category: 'Getting Started', question: 'What is Fynora?', answer: 'Fynora is a personal finance platform that imports your bank/card statements, categorizes transactions automatically, and gives you one dashboard across accounts, budgets, goals, and investments.', description: "Fynora is a personal finance platform that imports your bank and card statements, categorizes transactions automatically and shows one dashboard.", related: ['supported-file-formats', 'plans-and-prices'] },
  { slug: 'do-i-need-to-connect-my-bank-account', category: 'Getting Started', question: 'Do I need to connect my bank account?', answer: "No live bank connection is required. You export a CSV or PDF statement from your bank or card's own portal and upload it to Fynora — you never need to share your bank login.", description: "No live bank connection is required. Export a CSV or PDF statement from your bank or card portal and upload it. Fynora never needs your bank login.", related: ['supported-file-formats'] },

  { slug: 'what-do-i-need-to-sign-up', category: 'Creating an Account', question: 'What do I need to sign up?', answer: 'A full name, email address, mobile number, and a password of at least 8 characters. You\'ll verify your phone number with an OTP right after registering.' },
  { slug: 'same-email-or-phone-on-two-accounts', searchWords: 'login', category: 'Creating an Account', question: 'Can I use the same email or phone number twice?', answer: 'No — each email address and mobile number can only be registered to one account. If you are told an account already exists, sign in to that one instead.' },

  { slug: 'log-in-with-phone-number', searchWords: 'login log in', category: 'Signing In', question: 'Can I sign in with my phone number instead of email?', answer: 'Yes. The sign-in field accepts either your email address or your registered mobile number — you don\'t need to remember which one you used to register.' },
  { slug: 'too-many-wrong-passwords', searchWords: 'login log in locked out security', category: 'Signing In', question: 'What happens if I enter the wrong password too many times?', answer: 'After several wrong passwords in a row, your account is locked for a short time to protect it. Then it unlocks automatically.' },
  { slug: 'why-verify-phone-number', searchWords: 'login log in otp verification', category: 'Signing In', question: 'Why do I need to verify my phone number?', answer: "Phone verification confirms the mobile number on your account is yours. You need to finish it before you can use the rest of Fynora." },

  { slug: 'supported-file-formats', category: 'Importing Statements', question: 'Which file formats are supported?', answer: 'PDF and CSV only: CSV exports from your bank or card portal, and PDF statements, including password-protected ones your bank emails you. Excel files (.xls or .xlsx) are not accepted; if your bank offers one, download the CSV or PDF version instead. Banks name their columns differently, such as "Debit (INR)" or "Withdrawal Amt", and Fynora recognizes the common ones. PDF support is built for digital, text-based statements; a scanned or photographed PDF may not read reliably, so use your bank\'s digital PDF or a CSV export instead. If your bank lets you choose, pick a file that shows the balance after each transaction: when Fynora has nothing to check the amounts against, our team checks the statement by hand first, which can take up to 48 hours.', description: "PDF and CSV only, including password-protected PDFs. Excel files (.xls or .xlsx) are not accepted, and a scanned PDF may not read reliably." },
  // Gate 2b (spec §3): sharing a statement in from the phone's mail app. Proven on iOS from Files and
  // on Android up to the share sheet; see the PR for what each platform was checked on.
  { slug: 'import-statement-from-email', category: 'Importing Statements', question: 'Can I import a statement straight from my email?', answer: 'Yes, in the Fynora app on your phone. Statement in your email? Open the email, tap the PDF, then Share → Fynora.' },
  { slug: 'import-statements-for-multiple-accounts', category: 'Importing Statements', question: 'Can I import statements for more than one account?', answer: 'Yes. Fynora matches each statement to one of your accounts or suggests a new one, and you confirm it before anything is added.' },
  { slug: 'importing-the-same-statement-twice', searchWords: 'duplicate transaction duplicate transactions', category: 'Importing Statements', question: 'What if I import the same statement twice?', answer: 'Fynora looks for duplicates. Transactions you may already have are marked during import, so you can choose to keep or skip each one.', related: ['past-imports'] },

  { slug: 'add-account-manually', category: 'Managing Accounts', question: 'Can I add an account manually?', answer: 'Yes — from the Accounts page you can add a savings account, credit card, wallet, or investment account by hand, including an optional account holder name and masked account number.', description: "Yes. From the Accounts page you can add a savings account, credit card, wallet or investment account by hand, with an optional holder name and masked number." },
  { slug: 'how-account-numbers-are-displayed', searchWords: 'masked hidden', category: 'Managing Accounts', question: 'How is my account number displayed?', answer: 'Account numbers are partly hidden by default. Tap the eye icon to show yours. This changes only what is on your screen, not how the number is stored.' },

  { slug: 'edit-imported-transaction', category: 'Transactions', question: 'Can I edit a transaction after it\'s imported?', answer: 'Yes. You can edit or delete any transaction. You can change its category, merchant, description, notes, tags, date, amount and type.' },
  { slug: 'wrong-transaction-category', searchWords: 'wrong category categorization correction', category: 'Transactions', question: 'Why was my transaction categorized incorrectly?', answer: 'A category is a suggestion you can change. Fix it once and Fynora uses your choice for that merchant next time, unless you change only that one transaction.' },
  { slug: 'deleting-a-transaction-updates-dashboard', category: 'Transactions', question: 'What happens to my Dashboard when I delete a transaction?', answer: 'Deleting or editing a transaction updates your Dashboard, Accounts, Budgets, Reports, Goals and Insights.' },

  { slug: 'set-a-budget', category: 'Budgets', question: 'How do I set a budget?', answer: 'Go to Budgets, choose a category, and set a monthly limit. Your spending against that limit updates as you import transactions.' },
  { slug: 'over-budget-warning', searchWords: 'over budget warning alert', category: 'Budgets', question: 'How can I tell I\'m close to my budget?', answer: 'On the Budgets page, each budget is marked Over, Heading over at this pace or On track, and its bar changes color to match.' },

  { slug: 'track-a-savings-goal', category: 'Goals', question: 'How do I track a savings goal?', answer: 'Create a goal with a target amount and, optionally, a target date. Add contributions as you save, and Fynora tracks your percentage complete.', related: ['set-a-budget', 'spending-trends-over-months'] },

  { slug: 'track-investments', category: 'Investments', question: 'Can I track my investments alongside everyday spending?', answer: 'Yes — investment accounts contribute to your overall net worth figure alongside savings and credit card accounts.', related: ['add-account-manually'] },

  { slug: 'spending-trends-over-months', searchWords: 'cash flow trend chart', category: 'Reports', question: 'Can I see spending trends over multiple months?', answer: 'Yes. Reports, and Month by month on your Dashboard, show your income and expenses across several months.', related: ['how-ai-insights-work', 'set-a-budget'] },

  { slug: 'plans-and-prices', category: 'Billing & Subscriptions', question: 'What plans does Fynora offer?', answer: 'Two: Free and Plus (₹249/month or ₹1,999/year). Listed prices include 18% GST. For a web subscription, your Fynora invoice shows the GST part separately; App Store and Google Play purchases are invoiced by Apple or Google.', description: "Fynora has two plans: Free and Plus (₹249/month or ₹1,999/year). Listed prices include 18% GST." },
  { slug: 'upgrade-downgrade-or-switch-billing-cycle', category: 'Billing & Subscriptions', question: 'How do I upgrade, downgrade, or switch billing cycle?', answer: "To upgrade, open Billing in the app, choose monthly or yearly, and pay through Razorpay. Plus turns on as soon as the payment is confirmed. To go back to Free, cancel Plus in Billing: you keep it until the end of the period you paid for. To switch between monthly and yearly, cancel first, then choose the other one once your current period ends.", description: "Upgrade in Billing and pay through Razorpay. To switch between monthly and yearly, cancel first, then choose the other once your current period ends." },
  { slug: 'cancel-subscription', category: 'Billing & Subscriptions', question: 'What happens if I cancel?', answer: "Your plan stays active until the end of the current billing period, then moves to Free automatically — no early cutoff, and no partial refund for time already paid for.", description: "Your plan stays active until the end of the current billing period, then moves to Free automatically. There is no partial refund for time already paid." },
  { slug: 'pause-subscription', category: 'Billing & Subscriptions', question: 'Can I pause my subscription instead of cancelling?', answer: 'For a web subscription, yes, once your regular billing has started. Billing stops right away and Plus features turn off until you resume. Your plan and payment setup stay in place, so resuming needs no new checkout. App Store and Google Play subscriptions are managed in the store, not in Fynora.', description: 'For a web subscription, yes, once your regular billing has started. Plus turns off until you resume. App Store and Google Play subscriptions are managed there.' },
  { slug: 'payment-invoice', category: 'Billing & Subscriptions', question: 'Can I get an invoice for a payment?', answer: "Yes — every successful payment in your payment history on the Billing page has View and Download options for its invoice PDF. Pending and failed payments don't have one, since nothing was charged. A refunded payment keeps its invoice as the record of the charge.", description: "Yes. Successful and refunded payments on the Billing page have View and Download options for the invoice PDF. Failed payments have none." },
  { slug: 'card-details-storage', category: 'Billing & Subscriptions', question: 'Does Fynora store my card details?', answer: "No — Razorpay authorizes every charge directly with your bank. Fynora only ever sees your card's network and last four digits after a charge succeeds, for display on your Billing page.", description: "No. Razorpay authorizes every charge directly with your bank. Fynora only sees your card's network and last four digits, for display on your Billing page." },
  { slug: 'app-store-or-google-play-subscription', category: 'Billing & Subscriptions', question: 'I subscribed through the App Store or Play Store — can I manage it from Fynora?', answer: "No. A subscription bought that way is managed by Apple or Google, not Razorpay — change your plan, update payment, or cancel from your device's own subscription settings instead. Billing shows it as read-only.", description: "No. A subscription bought through the App Store or Google Play is managed by Apple or Google. Change or cancel it from your device's subscription settings." },

  { slug: 'how-ai-insights-work', searchWords: 'recommendation recommendations trend', category: 'AI Insights', question: 'How does AI Insights work?', answer: 'Insights come from your own transactions: your biggest spending category, which categories went up or down, and the merchants you spend the most with. Sometimes Fynora suggests a next step, such as a budget for a category that has gone up.', description: "Insights come from your own transactions: your biggest spending category, which categories went up or down, and the merchants you spend the most with.", related: ['spending-trends-over-months', 'wrong-transaction-category'] },

  { slug: 'past-imports', category: 'Statement History', question: 'Where can I see past imports?', answer: 'Statement History groups your imports by account. Each import shows the options it has: view its transactions, download the original file, re-import it, or delete it.', description: 'Statement History groups your imports by account. From there you can view transactions, download the original, re-import or delete it.', related: ['importing-the-same-statement-twice'] },
  { slug: 'delete-account-with-statements', searchWords: 'restore account recover', category: 'Statement History', question: 'What happens if I delete an account with statements?', answer: 'A deleted account remains visible in Statement History for 7 days from the deletion date before it disappears, in case you need to reference it.', related: ['re-import-into-deleted-account'] },

  { slug: 'zero-transactions-found', searchWords: 'zero transactions column header error', category: 'Troubleshooting', question: 'My statement showed "0 transactions found" — what happened?', answer: 'Fynora couldn\'t find any transactions in this file. Download a fresh PDF or CSV from your bank and upload that. If it happens again, contact support and attach the file.', description: "Fynora couldn't find any transactions in this file. Upload a fresh PDF or CSV from your bank, or contact support and attach the file.", related: ['supported-file-formats', 'contact-support'] },
  { slug: 're-import-into-deleted-account', searchWords: 'restore account recover', category: 'Troubleshooting', question: 'I can\'t re-import a statement into a deleted account.', answer: 'A deleted account can\'t receive new statements. If you need the account back, contact support within 7 days of deleting it.', related: ['delete-account-with-statements'] },

  { slug: 'contact-support', category: 'Contact Support', question: 'How do I reach support?', answer: `Already a Fynora customer? Sign in and open Support from the Help menu (top right) to file a ticket. You can attach a screenshot or file, and track its status. Not signed in, or asking about something else? Email ${SUPPORT_EMAIL}. For an import problem, attach the file if you can, with sensitive numbers hidden if you prefer.`, description: `Customers can sign in and open Support from the Help menu to file and track a ticket. Not signed in, or something else? Email ${SUPPORT_EMAIL}.` },
  { slug: 'support-ticket-status', searchWords: 'login log in', category: 'Contact Support', question: 'Can I check the status of a support ticket I filed?', answer: 'Yes — "My Tickets," in the Help menu once you\'re signed in, lists every ticket you\'ve filed along with its current status (Open, In Progress, Resolved, or Closed).', description: "Yes. My Tickets, in the Help menu once you're signed in, lists every ticket you've filed with its status: Open, In Progress, Resolved or Closed." },
  { slug: 'support-ticket-vs-feedback', category: 'Contact Support', question: 'What\'s the difference between a support ticket and feedback?', answer: 'A support ticket is for something specific that\'s broken or wrong with your account — it gets a status and a response. "Send feedback" (also in the Help menu) is for a general bug report, feature request, or idea. Feedback goes to our team, but doesn\'t get an individual reply or a status you can track.', description: "A support ticket is for something broken in your account and gets a status and a response. Feedback is for bug reports and ideas, with no individual reply." },
];

export const HELP_CATEGORIES = Array.from(new Set(HELP_ARTICLES.map((a) => a.category)));

/** The route App.tsx renders every article at. */
export const HELP_ARTICLE_ROUTE = '/help/:slug';

/** An article's address: '/help/<slug>'. */
export function helpArticlePath(article: Pick<HelpArticle, 'slug'>): string {
  return `/help/${article.slug}`;
}

/** The article at a slug, or undefined. Exact match: slugs are lower-case by rule. */
export function helpArticleBySlug(slug: string | undefined): HelpArticle | undefined {
  return slug === undefined ? undefined : HELP_ARTICLES.find((a) => a.slug === slug);
}

/** The article an address names ('/help/<slug>', trailing slash allowed), or undefined. */
export function helpArticleForPath(pathname: string): HelpArticle | undefined {
  const match = /^\/help\/([^/]+)\/?$/.exec(pathname);
  return match ? helpArticleBySlug(match[1]) : undefined;
}

/** The article's meta description: its own, or its answer when that already fits a result. */
export function helpArticleDescription(article: HelpArticle): string {
  return article.description ?? article.answer;
}

/**
 * What to read next: the article's category first, then its own `related` picks, never itself,
 * never twice, at most `limit`.
 */
export function relatedHelpArticles(article: HelpArticle, limit = 5): HelpArticle[] {
  const sameCategory = HELP_ARTICLES.filter((a) => a.category === article.category && a.slug !== article.slug);
  const picked = (article.related ?? []).map((slug) => {
    const found = helpArticleBySlug(slug);
    if (!found) throw new Error(`helpArticles: ${article.slug} lists an unknown related slug ${slug}`);
    return found;
  });
  const seen = new Set<string>([article.slug]);
  const out: HelpArticle[] = [];
  for (const a of [...sameCategory, ...picked]) {
    if (seen.has(a.slug)) continue;
    seen.add(a.slug);
    out.push(a);
  }
  return out.slice(0, limit);
}
