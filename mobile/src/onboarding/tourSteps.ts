export interface TourStep {
  key: string;
  tab: 'Home' | 'Transactions' | 'Import' | 'Insights' | 'More';
  title: string;
  body: string;
}

// Web's Sidebar shows every target as a persistent link, so its tour never navigates. Mobile's
// bottom tab bar is narrower (Home/Transactions/Import/Insights/More only -- AppTabs.tsx);
// Accounts/Budgets/Goals live as rows inside the More tab's own list screen (MoreScreen.tsx), not
// as separate top-level tabs -- Insights used to as well, until it was promoted to its own tab,
// swapping with Goals (which moved the other way). The More menu lists Insights again now, as the
// shared taxonomy requires, but the tour still points at its tab. This tour therefore navigates
// the tab bar as it advances -- see the design spec's §7 addendum.
export const TOUR_STEPS: TourStep[] = [
  { key: 'home', tab: 'Home', title: 'Your finances at a glance',
    body: 'See your spending, budgets, goals and balances from the statements you add.' },
  { key: 'accounts', tab: 'More', title: 'Accounts',
    body: 'See the accounts you track in Fynora in one place.' },
  { key: 'import', tab: 'Import', title: 'Import bank statements',
    body: 'Upload your bank statements. Fynora reads and sorts your transactions for you to check.' },
  { key: 'transactions', tab: 'Transactions', title: 'Explore your transactions',
    body: 'Search, filter and categorize your transactions to see where your money goes.' },
  { key: 'budgets', tab: 'More', title: 'Stay within budget',
    body: 'Create monthly budgets and track your spending against them as you add statements.' },
  { key: 'goals', tab: 'More', title: 'Track your savings goals',
    body: 'Set savings goals for an emergency fund, a holiday or a new car, and track your progress.' },
  { key: 'insights', tab: 'Insights', title: 'Spot spending patterns',
    body: 'See the trends and habits in the statements you add.' },
];
