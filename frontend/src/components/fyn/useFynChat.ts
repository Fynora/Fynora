import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { fynApi, fynChatApi, type FynAnswer, type FynFeedback, type FynPastTurn, type FynQuestion } from '../../api/endpoints';
import { FYN_AI_CONSENT_OFF } from '../../api/errorCodes';

export const FYN_HOME = ['fyn', 'home'];
export const FYN_CHATS = ['fyn', 'chats'];

/** A question and what came of it. */
export interface FynTurn {
  key: string;
  question: string | null;
  attachment?: string;
  state: 'waiting' | 'done' | 'failed';
  /** What is being done while waiting. */
  doing: string;
  /** The answer's own id, which a rating is saved against. */
  messageId: string | null;
  reply: string;
  /** Null for an answer in words alone. */
  answer: FynAnswer | null;
  next: FynQuestion[];
  feedback: FynFeedback | null;
  error: string | null;
  aiOff: boolean;
  again: (() => void) | null;
  /** Asked now, not brought back from a past chat: only this is announced. */
  live: boolean;
}

const DOING = { SPENDING: 'Adding up your payments…', BUDGETS: 'Checking your budgets…', BALANCE: 'Reading your balances…' };
const NOT_ANSWERED = "Fyn couldn't answer that right now. Please try again.";
const NO_CONNECTION = "You're offline or the connection dropped. Check it and try again.";

const blank = {
  attachment: undefined, state: 'waiting' as const, doing: '', messageId: null, reply: '', answer: null, next: [], feedback: null,
  error: null, aiOff: false, again: null, live: false,
};

/** Questions with their answers under them. One left without an answer says so. */
function fromPast(turns: FynPastTurn[]): FynTurn[] {
  const out: FynTurn[] = [];
  for (const t of turns) {
    if (t.role === 'user') {
      out.push({ ...blank, key: t.id, question: t.content, state: 'failed', error: "Fyn couldn't answer this one." });
      continue;
    }
    const asked = out[out.length - 1];
    const done = { state: 'done' as const, error: null, messageId: t.id, reply: t.content, answer: t.answer ?? null, feedback: t.feedback ?? null };
    if (asked && asked.state === 'failed') out[out.length - 1] = { ...asked, ...done };
    else out.push({ ...blank, key: t.id, question: null, ...done });
  }
  return out;
}

export type FynChat = ReturnType<typeof useFynChat>;

/**
 * One chat with Fyn: the turns on screen, and the chat on the server they belong to. Starting or opening
 * another chat gives up on whatever is still on its way, so a late answer never lands in the wrong one.
 */
export function useFynChat() {
  const client = useQueryClient();
  const [turns, setTurns] = useState<FynTurn[]>([]);
  const [opening, setOpening] = useState<'loading' | 'failed' | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const conversation = useRef<string | undefined>(undefined);
  /** The chat on screen. An answer that was asked for in another one is dropped. */
  const visit = useRef(0);
  const busy = useRef(false);
  const count = useRef(0);
  const rating = useRef(new Set<string>());

  const start = useCallback((id?: string) => {
    visit.current += 1;
    busy.current = false;
    conversation.current = id;
    setChatId(id ?? null);
    setTurns([]);
    setOpening(null);
  }, []);
  const fresh = useCallback(() => start(), [start]);

  const run = useCallback((question: string, doing: string, attachment: string | undefined,
    send: (id?: string) => Promise<Partial<FynTurn> & { conversationId: string }>) => {
    if (busy.current) return;
    busy.current = true;
    const mine = visit.current;
    const key = `asked-${++count.current}`;
    setTurns((now) => [...now, { ...blank, key, question, attachment, doing, live: true }]);
    const put = (part: Partial<FynTurn>) => setTurns((now) => now.map((t) => (t.key === key ? { ...t, ...part } : t)));
    void send(conversation.current).then(({ conversationId, ...part }) => {
      if (visit.current !== mine) return;
      conversation.current = conversationId;
      setChatId(conversationId);
      put({ ...part, state: 'done' });
    }, (e: unknown) => {
      if (visit.current !== mine) return;
      const response = (e as { response?: { data?: { message?: string; errorCode?: string } } }).response;
      const aiOff = response?.data?.errorCode === FYN_AI_CONSENT_OFF;
      put({
        state: 'failed', aiOff, error: response ? response.data?.message ?? NOT_ANSWERED : NO_CONNECTION,
        again: aiOff ? null : () => {
          if (busy.current) return;
          setTurns((now) => now.filter((t) => t.key !== key));
          run(question, doing, attachment, send);
        },
      });
    }).finally(() => {
      if (visit.current === mine) busy.current = false;
      void client.invalidateQueries({ queryKey: FYN_CHATS });
    });
  }, [client]);

  const ask = useCallback((q: FynQuestion) => run(q.text, DOING[q.lookup] ?? 'Looking…', undefined, async (id) => {
    const { conversationId, messageId, question, reply, answer, next } = await fynApi.ask(q, id);
    return { conversationId, messageId, question, reply, answer, next: next ?? [] };
  }), [run]);

  const type = useCallback((text: string, image?: File) => {
    const words = text.trim();
    if (!words && !image) return;
    run(words || 'What can you tell me about this screenshot?', 'Working on it…', image?.name, async (id) => {
      try {
        const { conversationId, messageId, reply, answer, next } = image
          ? await fynChatApi.sendScreenshot(image, words, id) : await fynChatApi.send(words, id, true);
        return { conversationId, messageId, reply, answer: answer ?? null, next: next ?? [] };
      } finally {
        // Answered or not, how many are left and whether typing is possible may have changed.
        void client.invalidateQueries({ queryKey: FYN_HOME });
      }
    });
  }, [run, client]);

  const open = useCallback((id: string) => {
    start(id);
    const mine = visit.current;
    busy.current = true;
    setOpening('loading');
    fynApi.chat(id).then((past) => {
      if (visit.current !== mine) return;
      setTurns(fromPast(past.turns));
      setOpening(null);
      busy.current = false;
    }, () => { if (visit.current === mine) setOpening('failed'); });
  }, [start]);

  /** The same thumb again takes the rating back. */
  const rate = useCallback((turn: FynTurn, value: FynFeedback) => {
    const { messageId, feedback, key } = turn;
    if (!messageId || rating.current.has(messageId)) return;
    rating.current.add(messageId);
    const next = feedback === value ? null : value;
    const put = (now: FynFeedback | null) => setTurns((all) => all.map((t) => (t.key === key ? { ...t, feedback: now } : t)));
    put(next);
    fynChatApi.setFeedback(messageId, next).catch(() => put(feedback)).finally(() => rating.current.delete(messageId));
  }, []);

  const waiting = opening === 'loading' || turns.some((t) => t.state === 'waiting');
  return useMemo(() => ({ turns, opening, chatId, waiting, ask, type, open, fresh, rate }),
    [turns, opening, chatId, waiting, ask, type, open, fresh, rate]);
}
