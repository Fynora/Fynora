import type { QueryClient } from '@tanstack/react-query';

/** Everything that shows imported payments, or counts them. */
const CHANGED_BY_AN_IMPORT = [
  'dashboard-summary', 'accounts', 'transactions', 'recent-transactions', 'goals', 'insights', 'ai-insights', 'recurring',
  'statement-imports', 'statement-import-groups', 'import-sessions', 'import-jobs-recent', 'account-coverage', 'budgets', 'report-months', 'report',
  // A category the file named is new after it.
  'categories',
  // The getting-started list, money with people, and the pass a first statement uses.
  'onboarding', 'people', 'passes-mine',
];

export const refreshAfterImport = (queryClient: QueryClient) =>
  CHANGED_BY_AN_IMPORT.forEach((key) => void queryClient.invalidateQueries({ queryKey: [key] }));
