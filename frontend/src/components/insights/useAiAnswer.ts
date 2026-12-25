import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { aiInsightsApi, type InsightsAnswer } from '../../api/endpoints';

/**
 * The open question's answer in AI's words, or null: until it is tapped, while AI writes, and whenever there is
 * no AI answer. The caller then shows the page's own answer, so nothing here is ever an error or a wait.
 *
 * Asked for by a tap and not by the page opening, because it can use one of a Free customer's AI answers. A tap
 * is for the figures on screen: new figures give a new answer, which needs a new tap.
 */
export function useAiAnswer(month: string, question: InsightsAnswer | undefined, offered: boolean | undefined) {
  const [tapped, setTapped] = useState<string | null>(null);
  // A saved page, or one from an older server, has no such field: undefined would tell useQuery to go ahead.
  const asked = offered === true && question !== undefined && tapped === question.answer;
  const { data } = useQuery({
    // Not under 'insights': a refresh of the page must not ask again.
    queryKey: ['insight-answer', month, question?.id, question?.answer],
    queryFn: () => aiInsightsApi.answer(month, question!.id),
    enabled: asked,
    // Words for the same figures do not change. No words yet: a later tap may ask again.
    staleTime: (query) => (query.state.data?.status === 'ready' ? Infinity : 60_000),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // The server may already have newer figures than this page; its words are then about those.
  const text = asked && data?.writtenByAi && data.answer === question.answer ? data.text : null;
  return { text, ask: (tappedQuestion: InsightsAnswer) => setTapped(tappedQuestion.answer) };
}

export const AI_ANSWER_LABEL = 'Written by AI from your own figures.';
