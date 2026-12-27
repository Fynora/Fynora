import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Clock } from 'lucide-react';
import { importJobsApi, type ImportJobProgress } from '../../api/endpoints';
import { GlassPanel } from '../../components/GlassPanel';
import { failureReason, isDismissable, label } from '../../lib/importJob';
import { formatDate } from '../../utils/date';

/**
 * Uploads that are still being read, are being checked, or never became a statement. Each opens the
 * import detail page (`/app/imports/:jobId`), which is otherwise reachable only by typing its address.
 * `jobs` is already what `listedRecentImports` lets through. Closed until it is asked for.
 */
export function UnfinishedUploads({ jobs }: { jobs: ImportJobProgress[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [dismissError, setDismissError] = useState<string | null>(null);

  // A failure stays listed until newer uploads push it out -- including after the statement was
  // uploaded again and imported -- so once read, the user can clear it. The server keeps the job;
  // only the list (on every device) stops showing it.
  async function dismiss(job: ImportJobProgress) {
    setDismissing(job.jobId);
    setDismissError(null);
    try {
      await importJobsApi.dismiss(job.jobId);
      queryClient.setQueryData<ImportJobProgress[]>(['import-jobs-recent'],
        (current) => current?.filter((j) => j.jobId !== job.jobId));
      void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
    } catch {
      setDismissError(`We couldn't dismiss ${job.fileName}. Please try again.`);
    } finally {
      setDismissing(null);
    }
  }

  if (jobs.length === 0) return null;
  return (
    <GlassPanel aria-label="Unfinished uploads" className="!p-0">
      <button type="button" onClick={() => setExpanded((open) => !open)} aria-expanded={expanded} className="flex min-h-[48px] w-full items-center gap-3 rounded-[20px] px-5 py-3 text-left">
        <Clock size={18} aria-hidden="true" className="flex-shrink-0 text-muted" />
        <span className="flex-1 text-sm font-semibold text-ink">
          {jobs.length === 1 ? "1 upload isn't finished." : `${jobs.length} uploads aren't finished.`}
        </span>
        <ChevronDown size={18} aria-hidden="true" className={`flex-shrink-0 text-muted ${expanded ? 'rotate-180' : ''}`} />
      </button>
      {expanded && (
        <div>
          {dismissError && <p className="px-5 pb-2 text-xs text-danger" role="alert">{dismissError}</p>}
          <ul>
            {jobs.map((job) => (
              // Two buttons side by side: a button may not contain another.
              <li key={job.jobId} className="flex items-start border-t border-ink/10">
                <button type="button" onClick={() => void navigate(`/app/imports/${job.jobId}`)} className="min-w-0 flex-1 px-5 py-3.5 text-left hover:bg-ink/5">
                  <span className="flex flex-wrap items-center justify-between gap-x-4">
                    <span className="min-w-0 text-sm font-medium text-ink [overflow-wrap:anywhere]">{job.fileName}</span>
                    <span className="flex-shrink-0 text-xs text-muted">{formatDate(job.createdAt)}</span>
                  </span>
                  <span className="mt-1 block text-xs text-muted">{label(job)}</span>
                  {failureReason(job) && (
                    <span className="mt-0.5 block text-xs text-muted" data-testid="recent-import-failure-reason">{failureReason(job)}</span>
                  )}
                </button>
                {isDismissable(job) && (
                  <button
                    type="button" onClick={() => void dismiss(job)} disabled={dismissing === job.jobId} aria-label={`Dismiss ${job.fileName}`}
                    className="min-h-[44px] flex-shrink-0 px-5 py-3.5 text-xs font-medium text-ink underline underline-offset-[3px] disabled:opacity-40"
                  >
                    {dismissing === job.jobId ? 'Dismissing…' : 'Dismiss'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </GlassPanel>
  );
}
