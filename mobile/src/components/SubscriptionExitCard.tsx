import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { exitSurveyApi, type ExitSurveyCard, type ExitSurveyReason } from '../api/endpoints';
import { toUserMessage } from '../lib/apiError';
import { EXIT_SURVEY_MAX_COMMENT, EXIT_SURVEY_REASONS, exitSurveyIntro } from '../lib/exitSurvey';
import { hapticError, hapticSelectionIfChanged, hapticSuccess } from '../lib/haptics';
import { reportTransportFailure, requestStartedAt } from '../lib/monitoring';
import { useSingleFlight } from '../lib/useSingleFlight';
import { radius, spacing, typography, useTheme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';

/**
 * "Why didn't you continue your paid plan?" (spec: docs/superpowers/specs/2026-12-12-subscription-exit-survey-design.md).
 * Port of frontend/src/components/SubscriptionExitCard.tsx: a card in the page, never a pop-up. The server decides who
 * sees it and how often; this renders nothing otherwise, and nothing while that is loading or could not be fetched.
 *
 * Only "Send feedback" can show an error, because the customer has typed something. Saying the card was seen, and
 * "Not now", fail silently: asking why someone left must never become one more thing in their way.
 */
export function SubscriptionExitCard() {
  const c = useTheme();
  const { data, isFetchedAfterMount } = useQuery({
    // Under 'entitlements', so whatever refreshes the customer's plan (a purchase here, or a billing change noticed
    // from another device) also asks again whether to show this. Someone who has paid must not be told it ended.
    queryKey: ['entitlements', 'subscription-exit-survey'], queryFn: () => exitSurveyApi.current(),
  });
  // From the first reason picked, the card stays as it is: a refetch that says "nothing to show" (answered on another
  // device, switched off) must not take away what the customer is typing.
  const [held, setHeld] = useState<ExitSurveyCard | null>(null);
  // Which showing was closed here: this tab stays mounted, so the next showing must still be able to appear.
  const [closed, setClosed] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // Only an answer fetched since this mount: a cached card may already be answered or put off.
  const card = held ?? (isFetchedAfterMount ? data : null);
  const showing = card ? `${card.id}:${card.showing}` : null;
  const visible = showing !== null && showing !== closed;

  const reported = useRef<string | null>(null);
  useEffect(() => {
    if (!visible || !card || reported.current === showing) return;
    reported.current = showing;
    exitSurveyApi.shown(card.id, card.showing).catch(() => {});
  }, [visible, card, showing]);

  if (!visible || !card) return null;

  function close() {
    setClosed(showing);
    setHeld(null);
    if (!sent) exitSurveyApi.dismiss(card!.id, card!.showing).catch(() => {});
    setSent(false);
  }

  return (
    <Card testID="subscription-exit-card" style={styles.card}>
      <View style={styles.header}>
        {sent ? (
          <Text style={[typography.bodyM, styles.flex, { color: c.ink }]} accessibilityLiveRegion="polite">
            Thank you. Your feedback helps us make Fynora better.
          </Text>
        ) : (
          <Text style={[typography.cardTitle, styles.flex, { color: c.ink }]} accessibilityRole="header">
            Help us make Fynora better
          </Text>
        )}
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={12} style={styles.close}>
          <Ionicons name="close" size={18} color={c.muted} />
        </Pressable>
      </View>
      {sent ? null : (
        <ExitSurveyForm card={card} onPicked={() => setHeld(card)} onNotNow={close} onSent={() => setSent(true)} />
      )}
    </Card>
  );
}

function ExitSurveyForm({ card, onPicked, onNotNow, onSent }: {
  card: ExitSurveyCard; onPicked: () => void; onNotNow: () => void; onSent: () => void;
}) {
  const c = useTheme();
  const singleFlight = useSingleFlight();
  const [reason, setReason] = useState<ExitSurveyReason | null>(null);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!reason) return;
    setError(null);
    await singleFlight(async () => {
      setSending(true);
      const startedAt = requestStartedAt();
      try {
        await exitSurveyApi.answer(card.id, reason, comment.trim() || null);
        hapticSuccess();
        onSent();
      } catch (e) {
        hapticError();
        reportTransportFailure(e, 'subscription-exit:answer', startedAt);
        setError(toUserMessage(e, "We couldn't send that. Please try again."));
        setSending(false);
      }
    });
  }

  return (
    <>
      <Text style={[typography.bodyM, { color: c.muted }]}>{exitSurveyIntro(card.planCode)}</Text>
      <Text style={[typography.labelM, styles.question, { color: c.ink }]}>
        What was the main reason you didn&apos;t continue?
      </Text>
      <View style={styles.reasons} accessibilityRole="radiogroup">
        {EXIT_SURVEY_REASONS.map((r) => {
          const active = r.key === reason;
          return (
            <Pressable
              key={r.key}
              disabled={sending}
              onPress={() => { hapticSelectionIfChanged(reason, r.key); setReason(r.key); onPicked(); }}
              accessibilityRole="radio"
              accessibilityLabel={r.label}
              accessibilityState={{ checked: active, disabled: sending }}
              style={[styles.reason, { borderColor: active ? c.primary : c.border, backgroundColor: active ? c.primaryLight : c.inputBg }]}
            >
              <Text style={[styles.reasonText, { color: active ? c.primary : c.ink }]}>{r.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {reason ? (
        <View style={styles.comment}>
          <Text style={[typography.labelM, { color: c.ink }]}>Anything else you&apos;d like us to know? (Optional)</Text>
          <TextInput
            value={comment}
            onChangeText={setComment}
            maxLength={EXIT_SURVEY_MAX_COMMENT}
            editable={!sending}
            multiline
            textAlignVertical="top"
            accessibilityLabel="Anything else you'd like us to know? Optional"
            style={[styles.textarea, { color: c.ink, backgroundColor: c.inputBg, borderColor: c.border }]}
          />
          <View style={styles.hintRow}>
            <Text style={[styles.hint, styles.flex, { color: c.muted }]}>Please don&apos;t include sensitive financial information.</Text>
            <Text style={[styles.hint, { color: c.muted }]}>{comment.length}/{EXIT_SURVEY_MAX_COMMENT}</Text>
          </View>
        </View>
      ) : null}

      {error ? <Text style={[styles.error, { color: c.dangerInk }]} accessibilityLiveRegion="polite">{error}</Text> : null}
      <View style={styles.actions}>
        <Button label={sending ? 'Sending…' : 'Send feedback'} onPress={() => void send()} loading={sending} disabled={!reason} />
        <Button label="Not now" variant="link" onPress={onNotNow} disabled={sending} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { marginBottom: spacing.md },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: spacing.xs },
  close: { marginLeft: spacing.sm, padding: spacing.xs },
  question: { marginTop: spacing.md, marginBottom: spacing.sm },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  reason: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  reasonText: { fontSize: 14 },
  comment: { marginTop: spacing.md, gap: spacing.sm },
  textarea: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 12, fontSize: 15, minHeight: 90 },
  hintRow: { flexDirection: 'row', gap: spacing.sm },
  hint: { fontSize: 12, lineHeight: 16 },
  error: { fontSize: 13, marginTop: spacing.sm },
  actions: { marginTop: spacing.md, gap: spacing.sm },
});
