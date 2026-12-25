import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, Plus } from 'lucide-react';
import { Navigate } from 'react-router-dom';
import { fynApi } from '../api/endpoints';
import { FynView } from '../components/fyn/FynView';
import { useFyn } from '../components/fyn/useFyn';
import { FYN_CHATS, type FynChat } from '../components/fyn/useFynChat';
import { PageLoading } from '../components/PageLoading';
import { groupChats } from '../lib/fyn';
import { SectionFailed } from './dashboard/SectionCard';

function PastChats({ chat }: { chat: FynChat }) {
  const [shown, setShown] = useState(false);
  const chatsQ = useInfiniteQuery({
    queryKey: FYN_CHATS, queryFn: ({ pageParam }) => fynApi.chats(pageParam), initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.more ? pages.length : undefined),
  });
  const groups = useMemo(() => groupChats((chatsQ.data?.pages ?? []).flatMap((p) => p.chats), new Date()), [chatsQ.data]);
  return (
    <div className="fyn-chats">
      <button type="button" aria-expanded={shown} aria-controls="fyn-past" onClick={() => setShown(!shown)} className="look-text inline-flex min-h-[44px] items-center gap-1.5 lg:hidden">
        Past chats <ChevronDown size={15} aria-hidden="true" className={shown ? 'rotate-180' : ''} />
      </button>
      <nav id="fyn-past" aria-label="Past chats" className={shown ? '' : 'max-lg:hidden'}>
        <button type="button" onClick={() => { chat.fresh(); setShown(false); }}
          className="mb-2 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-on-primary hover:bg-primary-dark">
          <Plus size={16} aria-hidden="true" /> New chat
        </button>
        {chatsQ.isError && <SectionFailed text="We couldn't load your past chats." onRetry={() => void chatsQ.refetch()} />}
        {groups.map((group) => (
          <div key={group.label}>
            <h2 className="px-3 pb-1 pt-3 text-sm font-medium text-muted">{group.label}</h2>
            <ul>
              {group.chats.map((c) => (
                <li key={c.id}>
                  <button type="button" aria-current={c.id === chat.chatId || undefined} className="fyn-chat" onClick={() => { chat.open(c.id); setShown(false); }}>
                    {c.title}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {chatsQ.hasNextPage && (
          <button type="button" disabled={chatsQ.isFetchingNextPage} onClick={() => void chatsQ.fetchNextPage()} className="look-text ml-2 mt-1 min-h-[44px]">
            Show older chats
          </button>
        )}
      </nav>
    </div>
  );
}

/** Ask Fyn as a page of its own, with past chats beside it (docs/superpowers/specs/2026-12-25-ask-fyn-redesign-design.md). */
export default function Fyn() {
  const { on, known, chat } = useFyn();
  if (!known) return <PageLoading />;
  // Not reported to navigation analytics: nobody chose to go Home, Ask Fyn is switched off.
  if (!on || !chat) return <Navigate to="/app" replace />;
  return (
    <div className="dash-page fyn-page">
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">Ask Fyn</h1>
      <PastChats chat={chat} />
      <div className="fyn-main"><FynView chat={chat} onLeave={() => {}} /></div>
    </div>
  );
}
