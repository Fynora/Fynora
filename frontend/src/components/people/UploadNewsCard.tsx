import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, Clock } from 'lucide-react';
import { insightsApi, peopleApi, type UploadMissingLine } from '../../api/endpoints';
import { Button } from '../../design-system';
import { dayMonth, rupees } from '../../lib/people';
import { formatDate } from '../../utils/date';
import { GlassPanel } from '../GlassPanel';

const TITLE = 'From your latest upload';
const KEY = ['people', 'upload-news'];

function missingWhen(m: UploadMissingLine): string {
  if (m.kind === 'SHARE') return `Usually comes on ${dayMonth(m.due)}`;
  return m.due !== m.billDate ? `Due on ${dayMonth(m.due)}` : `Bill on ${dayMonth(m.billDate)}`;
}

function missingTitle(m: UploadMissingLine): string {
  const what = m.forLabel ?? 'a bill';
  return m.kind === 'SHARE'
    ? `No payment from ${m.label} for their share of ${what} has shown up in your statements yet.`
    : `No payment from ${m.label} for their part of ${what} has shown up in your statements yet.`;
}

/**
 * People Part 15 (Sid 2026-12-10): what the latest upload brought about money with people -- shares the
 * every-month rules linked by themselves, how many people payments from it wait for an answer in Worth a look, and
 * shares or split parts that should have come inside its dates and did not. Stays until "Got it" or the
 * next upload. Absent with nothing to say, or on a server without it.
 */
export function UploadNewsCard() {
  const client = useQueryClient();
  const newsQ = useQuery({ queryKey: KEY, queryFn: () => peopleApi.uploadNews(), retry: false });
  const [failed, setFailed] = useState(false);
  const news = newsQ.data;
  if (!news) return null;

  async function gotIt() {
    if (!news) return;
    setFailed(false);
    try {
      await insightsApi.acknowledge('UPLOAD_NEWS', news.uploadKey);
      client.setQueryData(KEY, null);
    } catch {
      setFailed(true);
    }
  }

  return (
    <GlassPanel aria-labelledby="upload-news-title">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 id="upload-news-title" className="font-display text-base font-semibold text-ink">{TITLE}</h2>
        <Button size="sm" variant="secondary" className="min-h-[44px]" aria-label="Got it: From your latest upload" onClick={() => void gotIt()}>Got it</Button>
      </div>
      <ul>
        {news.linked.map((l) => (
          <li key={l.billId} className="flex items-center gap-3 text-sm border-b border-dashed py-2">
            <ArrowDownLeft size={14} className="text-primary" aria-hidden />
            <span className="flex-1 min-w-0 text-ink">
              {`Matched ${l.shares} ${l.shares === 1 ? 'share' : 'shares'} of ${l.billLabel} (${formatDate(l.billDate, { month: 'short' })}) to payments received`}
            </span>
            <span className="font-medium text-success">{`+${rupees(l.amount)}`}</span>
          </li>
        ))}
        {news.missing.map((m, i) => (
          <li key={`${m.kind}|${m.personKey}|${m.billDate}|${i}`} className="flex items-center gap-3 text-sm border-b border-dashed py-2">
            <Clock size={14} className="text-warning" aria-hidden />
            <span className="flex-1 min-w-0">
              <span className="block text-ink">{missingTitle(m)}</span>
              <span className="block text-2xs text-muted">
                {missingWhen(m)}
              </span>
            </span>
            <span className="font-medium text-muted">{rupees(m.amount)}</span>
          </li>
        ))}
      </ul>
      {news.toAnswer > 0 && (
        <p className="text-sm text-ink mt-3">
          {`${news.toAnswer} ${news.toAnswer === 1 ? 'payment' : 'payments'} with people to review in Worth a look.`}
        </p>
      )}
      {failed && <p role="alert" className="text-xs text-danger mt-2">We couldn't hide this update. Please try again.</p>}
    </GlassPanel>
  );
}
