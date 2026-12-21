/** What each tour step highlights. Every one is on the bottom bar, which is always on screen. */
export type TourTargetKey = 'home' | 'import' | 'transactions' | 'insights' | 'more';

export interface TourStep {
  /** Also the tour target it highlights (TourTargetRegistry). */
  key: TourTargetKey;
  /** The tab shown while the step is open. */
  tab: 'Home' | 'Transactions' | 'Import' | 'Insights' | 'More';
  /** Ionicons name. */
  icon: string;
  title: string;
  body: string;
  /** A button that leaves the tour to do the thing the step is about. */
  action?: { label: string };
}

// Five steps, each pointing at the bottom bar (design: docs/superpowers/specs/
// 2026-12-21-phone-tour-redesign-design.md). Adding a statement comes second because it is the
// step new people skip. It stays on Home: "+" opens a menu, not the Import screen, so showing
// Import there would show a screen the highlighted button does not lead to. Accounts, Budgets and
// Goals are one step on the More tab, where they live.
export const TOUR_STEPS: TourStep[] = [
  { key: 'home', tab: 'Home', icon: 'home', title: 'Your money at a glance',
    body: 'Spending, budgets and balances, all from the statements you add.' },
  { key: 'import', tab: 'Home', icon: 'document-text', title: 'Add your first statement',
    body: 'Tap + and choose a PDF or CSV statement from your bank. You check the transactions before anything is added.',
    action: { label: 'Add a statement' } },
  { key: 'transactions', tab: 'Transactions', icon: 'swap-horizontal', title: 'Every rupee, sorted',
    body: "Search and filter your transactions, and fix a category if it's wrong." },
  { key: 'insights', tab: 'Insights', icon: 'stats-chart', title: 'See where it goes',
    body: 'Spot your patterns and habits, month by month.' },
  { key: 'more', tab: 'More', icon: 'flag', title: 'Plan ahead',
    body: 'Budgets, savings goals and all your accounts are under More.' },
];
