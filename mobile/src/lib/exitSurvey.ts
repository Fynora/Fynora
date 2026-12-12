import type { ExitSurveyReason } from '../api/endpoints';

/** The answers to "What was the main reason you didn't continue?", in the order they are shown.
 *  Same list in frontend/src/lib/exitSurvey.ts; the server refuses anything else (SubscriptionExitSurvey.Reason). */
export const EXIT_SURVEY_REASONS: { key: ExitSurveyReason; label: string }[] = [
  { key: 'TOO_EXPENSIVE', label: 'It was too expensive' },
  { key: 'NOT_USED_ENOUGH', label: "I didn't use it enough" },
  { key: 'MISSING_FEATURE', label: 'A feature I needed was missing' },
  { key: 'TECHNICAL_ISSUES', label: 'I experienced technical issues' },
  { key: 'PAYMENT_FAILED', label: "My payment didn't go through" },
  { key: 'SHORT_TERM_NEED', label: 'I only needed it for a short time' },
  { key: 'SWITCHED_APP', label: 'I switched to another app' },
  { key: 'OTHER', label: 'Other' },
];

/** The server's limit (SubscriptionExitSurveyDto.MAX_COMMENT). */
export const EXIT_SURVEY_MAX_COMMENT = 1000;

/** "paid" because the customer may have free Plus, from a gift or a reward, while reading this. */
export function exitSurveyIntro(planCode: string | null): string {
  const plan = planCode ? `${planCode.charAt(0)}${planCode.slice(1).toLowerCase()} ` : '';
  return `Your paid ${plan}plan has ended. We'd love to understand why.`;
}
