import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { entitlementsApi, fynApi, type FynHome, type FynQuestion } from '../../api/endpoints';
import { FYN_PAGE, FynContext } from './useFyn';
import { FYN_HOME, useFynChat } from './useFynChat';

/** Sits inside ProtectedRoute, so signing out takes the chat with it. */
export function FynProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const onPage = useLocation().pathname.replace(/\/$/, '').toLowerCase() === FYN_PAGE;
  // The same key PremiumFeatureGate reads.
  const planQ = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine() });
  const features = planQ.data?.features;
  const on = features?.FYN_CHAT === true && features.FYN_ANSWERS === true;
  const known = !planQ.isLoading;
  const [panel, setPanel] = useState(false);
  const chat = useFynChat();
  const { fresh, ask: askChat, type } = chat;
  const opened = useRef(0);

  // Every opening starts a new chat; the last one is the first under "Past chats".
  const open = useCallback(() => {
    opened.current += 1;
    fresh();
    void client.invalidateQueries({ queryKey: FYN_HOME });
    if (!onPage) setPanel(true);
  }, [fresh, client, onPage]);
  const ask = useCallback((question: FynQuestion) => { open(); askChat(question); }, [open, askChat]);
  const askInWords = useCallback((text: string) => {
    open();
    const mine = opened.current;
    // Where nothing can be typed, Fyn opens and says why instead of sending the words to be refused.
    client.fetchQuery<FynHome>({ queryKey: FYN_HOME, queryFn: () => fynApi.home() })
      .then((home) => { if (home.typed.state === 'READY' && opened.current === mine) type(text); })
      .catch(() => {});
  }, [open, client, type]);
  const close = useCallback(() => setPanel(false), []);
  const expand = useCallback(() => { setPanel(false); void navigate(FYN_PAGE); }, [navigate]);

  const shown = on && panel && !onPage;
  const value = useMemo(() => ({ on, known, shown, chat, open, ask, askInWords, close, expand }),
    [on, known, shown, chat, open, ask, askInWords, close, expand]);
  return <FynContext.Provider value={value}>{children}</FynContext.Provider>;
}
