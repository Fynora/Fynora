# Insights AI wording Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** When someone allowed AI insights taps a question on Insights, AI may reword the answer the rules already show, on web and phone. Everyone else sees no change.

**Architecture:** `InsightsPageMath` builds each answer together with a typed fact sheet from the same figures. `POST /insights/page/answer` runs that sheet through the existing AI path (`AiInsightService`, generator, checker, renderer) as a third kind of text, `ANSWER`. The page itself never waits for AI: it shows the rules answer, and swaps it only when a checked AI text comes back.

**Tech Stack:** Java 25, Spring Boot, PostgreSQL, Flyway, React, Expo, react-query 5.

**Spec:** `docs/superpowers/specs/2026-12-24-insights-redesign-design.md` section 12; `docs/superpowers/specs/2026-10-22-ai-insights-foundation-design.md` sections 4 to 8.

## Global Constraints

- Rules answer first, for everyone. If AI fails, is slow or is not allowed, that answer stays and no error is shown.
- Label, only on AI text: "Written by AI from your own figures."
- Same consent, audience, entitlement, limits, budgets and checker as "Why?". `FYN_INSIGHTS_AUDIENCE` stays `internal`.
- No shop, person or account name is sent to AI, nor the name of a category the customer made. The server fills them in.
- AI never writes a figure, date or name. No advice, prediction or product.
- `/insights`, `/insights/story`, `/insights/narration` and `/insights/look-at/why` do not change, and no stored story or "Why?" text is regenerated: `ai-story-v2`, `ai-why-v2` and `policy-v2` stay as they are.
- The migration is the next free number: `V393`, because open PR #2992 holds `V392`. Check again before pushing.
- Tests use invented names and amounts only. The paid evaluation is not run without Sid's yes.

## Decisions made while planning

1. **AI is asked only when a question is tapped.** The first answer is open when the page loads. Asking then would spend a Free customer's allowance, and money, without anyone doing anything.
2. **Free uses the existing five "Why?" uses a month.** The design says "the same limits as today" and names no new allowance.
3. **The page says whether to ask** (`aiAnswers`: consent, plan and audience). Without it every customer would send a second, heavy request that is always refused.
4. **The comparison is a server-filled name** ("October", or "your 3-month average"), not "a usual month". The page compares with those months, and one month is not a usual month.
5. **An AI text must be as complete as the rules answer**: every category and payee named, with its change where it has one, and the payment figures used where the rules gave a reason. Otherwise the rules answer stays.
6. **Extra checks for answers** sit beside the shared checker with their own version: claims about size, frequency and "the most" must agree with the figures.
7. **An AI text is shown only for the answer it was written from.** The reply carries the rules answer; if the page is showing another one, the page keeps its own.
8. **No thumbs up or down yet.** Section 12 does not ask for them. The server already accepts them for any stored AI text.

## Review Focus

- The figures change between the page load and the tap: the old page must not show a text about new figures.
- Two categories with the same name, or a payee whose name holds braces: names stay whole and figures stay with their own name.
- AI turned off in Settings while an AI answer is cached: it is no longer shown.
- One earlier month, compared with a year ago: the month is named with its year.
- A refund from a purchase with no known payee: the sentence still reads.

---

### Task 1: Fact sheets for the answers

**Files:** create `service/InsightsQuestion.java`, `service/InsightAnswerFacts.java`; modify `InsightsPageMath`, `InsightsPageService`, `AiInsightFacts`, `InsightsPageDto`; test `InsightAnswerFactsTest`, `InsightsPageMathTest`.

**Produces:** `enum InsightsQuestion { HIGHER, LOWER, NEW, MOST_GO, MOST_OFTEN, MONEY_BACK }`; `record InsightAnswerFacts.Answer(InsightsQuestion id, String question, String answer, FactSheet facts)`; `InsightsPageMath.answers(Input): List<Answer>`; `InsightsPageService.answers(UUID, String): List<Answer>`; `InsightsAnswer(String id, String question, String answer)`; `Period.EARLIER`; metric `change` (rupees, with a direction).

- [x] Failing tests: each question's facts, displays and model JSON; no payee or customer-made category name in any model JSON; every existing question sentence unchanged.
- [x] Build, run `InsightsPageMathTest,InsightAnswerFactsTest,AiInsightFactsTest`, commit.

### Task 2: Prompt and checks

**Files:** create `service/AiInsightAnswerChecker.java`; modify `AiInsightGenerator`, `AiInsightChecker`, `AiInsightReason`, `AiInsightText`; test `AiInsightAnswerCheckerTest`, `AiInsightGeneratorTest`.

**Produces:** `AiInsightAnswerChecker.check(AiInsightTemplate, FactSheet, InsightsQuestion): AiInsightReason`, `POLICY_VERSION`; `AiInsightGenerator.generateAnswer(UUID, InsightsQuestion, FactSheet, String planCode)`, `ANSWER_PROMPT_VERSION = "ai-answer-v1"`, audit tool name `AI_INSIGHT_ANSWER`; reason `INCOMPLETE`.

- [x] Failing tests: one passing template per question; one rejected template per rule; story and "Why?" prompts byte for byte as before.
- [x] Build, run the checker and generator tests, commit.

### Task 3: Service, endpoint and table

**Files:** create `db/migration/V393__ai_insight_answers.sql`; modify `AiInsightService`, `AiInsightController`, `InsightsController`, `AiInsightDtos`, `DataExportService`; test `AiInsightServiceTest`, `AiInsightConcurrencyIT`, `InsightsPageIT`.

**Produces:** `POST /api/v1/insights/page/answer` with `{month, question}`, returning `{status, text, writtenByAi, answer}`; `InsightsPageDto.aiAnswers`.

- [x] Failing tests: refused, allowed, stored, failed (allowance given back), used up, budget spent, question gone, consent off, parallel taps make one call.
- [x] Build, run them, commit.

### Task 4: Web and phone

**Files:** `AskMonth` in both `MonthSections.tsx`, both `endpoints.ts` and generated types, `Insights.tsx`, `InsightsScreen.tsx`; Privacy page and its test.

- [x] Failing tests: rules answer at once; AI text and label after a tap; nothing sent on load, with the flag off, or twice; error, "generating" and a changed answer keep the rules text and show no label.
- [x] Build both, run both apps' Insights tests, types and lint, commit.

### Task 5: Evaluation, review, checks

- [x] `AiInsightsEvaluationIT` also writes and checks the answers. Do not run the paid part.
- [x] Review the whole diff against section 12, then full backend, web and phone suites.
- [x] Open the PR and stop.
