import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { importJobsApi, type ImportJobProgress } from '../../api/endpoints';
import { Card } from '../../components/Card';
import { HeldPasswordPanel } from '../../components/HeldPasswordPanel';
import { toUserMessage } from '../../lib/apiError';
import { fmtDate } from '../../lib/format';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import {
  canAddHeldPassword, detail, failureReason, isDismissable, isHeld, isReviewExpired, label, listedRecentImports, recentImportsRefetchIntervalMs,
} from '../../lib/importJob';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import { TextLink } from '../../components/sheet/SheetParts';

/**
 * Uploads that are still being read, are being checked, or never became a statement. One line until it
 * is asked for, or until a push or an email about one opens it. A failed load shows nothing: it is not
 * what the screen is for.
 */
export function UnfinishedUploads({ openedBy, onUploadAnother }: {
  /** When a push or an email about an upload was tapped. */
  openedBy?: number; onUploadAnother: () => void;
}) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(openedBy !== undefined);
  const [seen, setSeen] = useState(openedBy);
  if (openedBy !== seen) {
    setSeen(openedBy);
    setExpanded(true);
  }
  // What the push is about may be newer than the list this screen already has.
  useEffect(() => {
    if (openedBy !== undefined) void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
  }, [openedBy, queryClient]);

  const { data = [] } = useQuery({
    queryKey: ['import-jobs-recent'], queryFn: () => importJobsApi.recent(), retry: false,
    refetchInterval: (query) => recentImportsRefetchIntervalMs(query.state.data ?? []),
  });
  const jobs = listedRecentImports(data);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [dismissError, setDismissError] = useState<string | null>(null);

  // A failure stays listed until newer uploads push it out, also after the statement was uploaded again,
  // so once read it can be cleared. The server keeps the job; only the list stops showing it.
  async function dismiss(job: ImportJobProgress) {
    setDismissing(job.jobId);
    setDismissError(null);
    const startedAt = requestStartedAt();
    try {
      await importJobsApi.dismiss(job.jobId);
      hapticSuccess();
      queryClient.setQueryData<ImportJobProgress[]>(['import-jobs-recent'], (current) => current?.filter((j) => j.jobId !== job.jobId));
      void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
    } catch (e) {
      hapticError();
      reportTransportFailure(e, 'statement-history:dismiss-import', startedAt);
      setDismissError(toUserMessage(e, `We couldn't dismiss ${job.fileName}. Please try again.`));
    } finally {
      setDismissing(null);
    }
  }

  if (jobs.length === 0) return null;
  const locked = jobs.filter(canAddHeldPassword).length;
  const title = jobs.length === 1 ? "1 upload isn't finished" : `${jobs.length} uploads aren't finished`;
  const password = locked === 0 ? null : jobs.length === 1 ? 'It needs its password' : locked === 1 ? 'One needs its password' : `${locked} need their passwords`;
  return (
    <Card style={styles.card}>
      <Pressable
        onPress={() => setExpanded(!expanded)} accessibilityRole="button" accessibilityState={{ expanded }}
        accessibilityLabel={password ? `${title}. ${password}` : title} style={styles.head}
      >
        <Ionicons name="time-outline" size={20} color={c.mutedInk} />
        <View style={styles.grow}>
          <Text style={[typography.labelM, { color: c.ink }]}>{title}</Text>
          {password ? <Text style={[typography.bodyS, { color: c.warningInk }]}>{password}</Text> : null}
        </View>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={c.mutedInk} />
      </Pressable>
      {expanded && dismissError ? <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{dismissError}</Text> : null}
      {expanded ? jobs.map((job) => {
        const reason = failureReason(job) ?? detail(job);
        const added = fmtDate(job.createdAt);
        return (
          <View key={job.jobId} testID={`recent-import-${job.jobId}`} style={[styles.job, { borderTopColor: withAlpha(c.ink, 0.1) }]}>
            <Text numberOfLines={2} style={[typography.labelM, { color: c.ink }]}>{job.fileName}</Text>
            {/* An expired review ended without importing anything, as a failure does. */}
            <Text style={[typography.bodyS, { color: job.status === 'FAILED' || isReviewExpired(job) ? c.warningInk : c.mutedInk }]}>
              {label(job)}{added ? `, ${added}` : ''}
            </Text>
            {reason ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{reason}</Text> : null}
            {/* Shows only for a locked statement waiting for its password (V379). */}
            <HeldPasswordPanel
              job={job}
              onJob={(next) => {
                queryClient.setQueryData<ImportJobProgress[]>(['import-jobs-recent'], (current) => current?.map((j) => (j.jobId === next.jobId ? next : j)));
                void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
              }}
            />
            <View style={styles.links}>
              {/* The reason of an expired review says to upload it again, and the apology for a late check to
                  upload another one meanwhile, so each has the way to do it. */}
              {isReviewExpired(job) ? <TextLink label="Upload it again" spoken={`Upload ${job.fileName} again`} onPress={onUploadAnother} /> : null}
              {isHeld(job) && job.holdOverdue ? (
                <TextLink label="Upload a different statement" spoken={`Upload a different statement instead of ${job.fileName}`} onPress={onUploadAnother} />
              ) : null}
              {isDismissable(job) ? (
                <TextLink label="Dismiss" spoken={`Dismiss ${job.fileName}`} disabled={dismissing === job.jobId} onPress={() => void dismiss(job)} />
              ) : null}
            </View>
          </View>
        );
      }) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: spacing.xs },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 48 },
  grow: { flex: 1 },
  job: { paddingVertical: spacing.sm, gap: 2, borderTopWidth: StyleSheet.hairlineWidth },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.ml },
});
