export interface TourStep {
  targetSelector: string;
  title: string;
  body: string;
}

export const TOUR_STEPS: TourStep[] = [
  { targetSelector: '[data-tour="dashboard"]', title: 'Your finances at a glance',
    body: 'See your spending, budgets, goals and balances from the statements you add.' },
  { targetSelector: '[data-tour="accounts"]', title: 'Accounts',
    body: 'See the accounts you track in Fynora in one place.' },
  { targetSelector: '[data-tour="import"]', title: 'Import bank statements',
    body: 'Upload your bank statements. Fynora reads and sorts your transactions for you to check.' },
  { targetSelector: '[data-tour="transactions"]', title: 'Explore your transactions',
    body: 'Search, filter and categorize your transactions to see where your money goes.' },
  { targetSelector: '[data-tour="budgets"]', title: 'Stay within budget',
    body: 'Create monthly budgets and track your spending against them as you add statements.' },
  { targetSelector: '[data-tour="goals"]', title: 'Track your savings goals',
    body: 'Set savings goals for an emergency fund, a holiday or a new car, and track your progress.' },
  { targetSelector: '[data-tour="insights"]', title: 'Spot spending patterns',
    body: 'See the trends and habits in the statements you add.' },
];
