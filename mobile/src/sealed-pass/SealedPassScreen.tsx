import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { passApi, referralsApi, type CreatedPass, type MyPasses, type PassQuestion } from '../api/endpoints';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import {
  FriendCodeCard, GrantsCard, MilestoneRow, REFERRAL_MILESTONE, ReferralList, useRedeem,
} from '../components/referralParts';
import { TextField } from '../components/TextField';
import { useAuth } from '../context/AuthContext';
import { toUserMessage } from '../lib/apiError';
import { withShareSuppression } from '../lib/appLock';
import { fmtCurrency } from '../lib/format';
import { hapticError, hapticSelection, hapticSuccess } from '../lib/haptics';
import { reportTransportFailure } from '../lib/monitoring';
import { trackNavigation } from '../lib/trackNavigation';
import { useSingleFlight } from '../lib/useSingleFlight';
import { useTransientFlag } from '../lib/useTransientFlag';
import type { AppTabParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';
import { radius, spacing, typography, useTheme } from '../theme';
import { PassCard } from './PassCard';
import { PASS_QUESTIONS, dayAndMonth, passLink, passMessage, questionText, whatsAppUrl } from './passCopy';

/** What a friend normally gets. More than this means the sender pays for Plus themselves. */
const USUAL_DAYS = 30;

type Navigation = BottomTabNavigationProp<AppTabParamList>;

function useAddStatement() {
  const navigation = useNavigation<Navigation>();
  return () => {
    trackNavigation('import-statement', 'contextual');
    navigation.navigate('Import');
  };
}

/** Refer and earn, while the sealed pass is switched on (spec 2026-12-24). */
export function SealedPassScreen({ passes }: { passes: MyPasses }) {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const { fullName } = useAuth();
  const [question, setQuestion] = useState<PassQuestion>('SMALL_PAYMENTS');
  const [made, setMade] = useState<CreatedPass | null>(null);
  const addStatement = useAddStatement();
  const given = made ?? passes;

  return (
    <GlassScreen style={styles.flex}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <TabScrollView
          contentContainerStyle={padForTabBar([styles.content, { paddingTop: insets.top + spacing.md }], tabBar)}
          scrollIndicatorInsets={{ bottom: tabBar }}
          keyboardShouldPersistTaps="handled"
        >
          <View>
            <Text accessibilityRole="header" style={[typography.screenTitle, { color: c.ink }]}>
              Send a friend a question about their money
            </Text>
            <Text style={[typography.bodyM, styles.under, { color: c.muted }]}>
              Their own bank statement has the answer. Only they see it.
            </Text>
          </View>
          <PassCard question={made?.question ?? question} from={fullName?.trim().split(/\s+/)[0]} days={given.friendDays}
            note={passes.passesLeft > 0 ? `${passes.passesLeft} left this month` : undefined} />
          {passes.blockedReason === 'STATEMENT' ? (
            <View style={styles.group}>
              <Heading text="Save your first statement first" under="Then you can send a friend a question about theirs." />
              <Button label="Add a statement" onPress={addStatement} />
            </View>
          ) : <SendPass passes={passes} question={question} onQuestion={setQuestion} made={made} onMade={setMade} />}
          <Terms passes={passes} />
          <Received passes={passes} />
          <Links passes={passes} current={made?.code} />
          <EarlierReferrals passes={passes} />
        </TabScrollView>
      </KeyboardAvoidingView>
    </GlassScreen>
  );
}

function Heading({ text, under }: { text: string; under?: string }) {
  const c = useTheme();
  return (
    <View>
      <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>{text}</Text>
      {under ? <Text style={[typography.bodyM, { color: c.muted }]}>{under}</Text> : null}
    </View>
  );
}

function SendPass({ passes, question, onQuestion, made, onMade }: {
  passes: MyPasses;
  question: PassQuestion;
  onQuestion: (q: PassQuestion) => void;
  made: CreatedPass | null;
  onMade: (pass: CreatedPass | null) => void;
}) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const oneAtATime = useSingleFlight();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, showCopied] = useTransientFlag();
  const [byHand, setByHand] = useState(false);

  /** The pass on screen, or a new one. Null when the server refused, which is then said in its words. */
  async function pass(): Promise<CreatedPass | null> {
    if (made) return made;
    setBusy(true);
    setError(null);
    try {
      const created = await passApi.create(question);
      onMade(created);
      return created;
    } catch (e) {
      hapticError();
      reportTransportFailure(e, 'passes:create');
      setError(toUserMessage(e, "We couldn't make this pass. Please try again."));
      return null;
    } finally {
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
    }
  }

  const send = () => oneAtATime(async () => {
    const ready = await pass();
    if (!ready) return;
    const message = passMessage(name, passLink(ready.code));
    try {
      // No canOpenURL first: see ReferralsScreen's CHANNELS for why it cannot be trusted here.
      await Linking.openURL(whatsAppUrl(message));
    } catch {
      // No WhatsApp on this phone. Closing the share sheet is not a failure either: the pass stays here.
      await withShareSuppression(() => Share.share({ message })).catch(() => {});
    }
  });

  const copy = () => oneAtATime(async () => {
    const ready = await pass();
    if (!ready) return;
    const ok = await copyLink(ready.code);
    setByHand(!ok);
    if (ok) showCopied();
  });

  const nameField = (
    <View>
      <TextField label="Friend's name, if you like" value={name} onChangeText={setName} maxLength={30} autoCorrect={false}
        autoCapitalize="words" autoComplete="off" returnKeyType="done" accessibilityHint="Only used in your message." />
      <Text style={[typography.bodyS, styles.nameHelp, { color: c.muted }]}>Only used in your message.</Text>
    </View>
  );
  const buttons = (
    <View style={styles.buttons}>
      <Button label="Send on WhatsApp" disabled={busy} onPress={() => void send()} />
      <Button label={copied ? 'Copied' : 'Copy link'} variant="secondary" disabled={busy} onPress={() => void copy()} />
    </View>
  );

  if (made) {
    return (
      <View style={styles.group}>
        <View accessible accessibilityLiveRegion="polite">
          <Heading text="Your pass is ready" under={`One person can open it, until ${dayAndMonth(made.lastDay)}.`} />
        </View>
        {nameField}
        {buttons}
        {byHand ? <CopyByHand code={made.code} /> : null}
        {passes.passesLeft > 0 ? (
          <Button label="Send another question" variant="link"
            onPress={() => { onMade(null); setByHand(false); setName(''); }} />
        ) : <Text style={[typography.bodyM, { color: c.muted }]}>No passes left this month</Text>}
      </View>
    );
  }
  // The app does not open for an unverified phone, so this only shows if that changes meanwhile.
  if (passes.blockedReason === 'PHONE') return <Heading text="Verify your phone number first" />;
  if (!passes.canSend) {
    return <Heading text="No passes left this month" under={`New ones on ${dayAndMonth(passes.nextPassesOn)}.`} />;
  }
  return (
    <View style={styles.group}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Pick the question" style={styles.choices}>
        <Heading text="Pick the question" />
        {PASS_QUESTIONS.map((q) => {
          const on = q === question;
          return (
            <Pressable key={q} disabled={busy} onPress={() => { hapticSelection(); onQuestion(q); }}
              accessibilityRole="radio" accessibilityLabel={questionText(q)} accessibilityState={{ checked: on, disabled: busy }}
              style={[styles.choice, { backgroundColor: c.inputBg, borderColor: on ? c.ink : c.border }]}>
              <View style={[styles.dot, { borderColor: on ? c.primary : c.muted, borderWidth: on ? 6 : 2 }]} />
              <Text style={[on ? typography.labelM : typography.bodyM, styles.shrink, { color: c.ink }]}>{questionText(q)}</Text>
            </Pressable>
          );
        })}
      </View>
      {nameField}
      {buttons}
      {error ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[typography.bodyM, { color: c.dangerInk }]}>{error}</Text>
      ) : null}
    </View>
  );
}

/** Says whether it worked: a copy that failed must never look like one that did. */
async function copyLink(code: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(passLink(code));
    hapticSuccess();
    return true;
  } catch {
    return false;
  }
}

function CopyByHand({ code }: { code: string }) {
  const c = useTheme();
  return (
    <View>
      <Text style={[typography.bodyS, { color: c.muted }]}>Copy your link:</Text>
      <Text selectable style={[typography.bodyM, { color: c.ink }]}>{passLink(code)}</Text>
    </View>
  );
}

function Terms({ passes }: { passes: MyPasses }) {
  const c = useTheme();
  const paying = passes.friendDays > USUAL_DAYS;
  const youGet = paying
    ? `You already pay for Plus, so your friend gets ${passes.friendDays} days instead of ${USUAL_DAYS}.`
    : passes.senderDays === 0
      ? `You've earned your ${passes.rewardLimit} free months this year. Your friend still gets ${passes.friendDays} days.`
      : `${passes.senderDays} days of Plus when a pass is used, up to ${passes.rewardLimit} times a year.`;
  return (
    <View style={styles.group}>
      <TermList>
        <Term term="They get">{`${passes.friendDays} days of Plus, from their first saved statement.`}</Term>
        <Term term="You get">{youGet}</Term>
        <Term term="Passes">{`${passes.sentThisMonth + passes.passesLeft} a month. New ones on ${dayAndMonth(passes.nextPassesOn)}.`}</Term>
        {passes.sentThisMonth > 0 ? <Term term="This month">{`${passes.sentThisMonth} sent, ${passes.usedThisMonth} used`}</Term> : null}
        {passes.rewardsThisYear > 0 ? (
          <Term term="Earned">{`${passes.rewardsThisYear} of ${passes.rewardLimit} free months this year`}</Term>
        ) : null}
      </TermList>
      <Text style={[typography.bodyM, { color: c.muted }]}>
        You never see their answer, their statement or their spending. You will know that a pass was used.
      </Text>
    </View>
  );
}

/** What each side gets, one line each. Also on the page a friend opens (screens/PassScreen.tsx). */
export function TermList({ children }: { children: ReactNode }) {
  const c = useTheme();
  return <View style={[styles.terms, { borderColor: c.border }]}>{children}</View>;
}

export function Term({ term, children }: { term: string; children: string }) {
  const c = useTheme();
  return (
    <View style={styles.term} accessible>
      <Text style={[typography.bodyM, styles.termName, { color: c.muted }]}>{term}</Text>
      <Text style={[typography.bodyM, styles.shrink, styles.flex, { color: c.ink }]}>{children}</Text>
    </View>
  );
}

/** The pass a friend sent this person. */
function Received({ passes }: { passes: MyPasses }) {
  const c = useTheme();
  const navigation = useNavigation<Navigation>();
  const addStatement = useAddStatement();
  const got = passes.received;
  if (!got) return null;
  return (
    <Card style={styles.card}>
      <View>
        <Text style={[typography.bodyS, { color: c.muted }]}>{`Your question from ${got.senderFirstName || 'a friend'}`}</Text>
        <Text style={[typography.cardTitle, { color: c.ink }]}>{questionText(got.question)}</Text>
      </View>
      {got.used ? (
        <Button label="See your answer" variant="secondary" onPress={() => {
          trackNavigation('referrals', 'contextual');
          navigation.navigate('More', { screen: 'PassAnswer', initial: false });
        }} />
      ) : <Button label="Add a statement to open it" variant="secondary" onPress={addStatement} />}
    </Card>
  );
}

/** Links made earlier, so one that was never sent is not lost. The server does not say which were opened. */
function Links({ passes, current }: { passes: MyPasses; current?: string }) {
  const c = useTheme();
  const links = passes.links.filter((l) => l.code !== current);
  const [copied, setCopied] = useState<string | null>(null);
  const [byHand, setByHand] = useState<string | null>(null);
  if (links.length === 0) return null;
  return (
    <Card style={styles.card}>
      <View>
        <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>Links you made</Text>
        <Text style={[typography.bodyS, { color: c.muted }]}>
          Each one opens for one person. Used ones stay here, and we can&apos;t say which.
        </Text>
      </View>
      {links.map((l) => (
        <View key={l.code}>
          <View style={styles.link}>
            <View style={[styles.flex, styles.shrink]}>
              <Text style={[typography.bodyM, { color: c.ink }]}>{questionText(l.question)}</Text>
              <Text style={[typography.bodyS, { color: c.muted }]}>{`Until ${dayAndMonth(l.lastDay)}`}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={`${copied === l.code ? 'Copied' : 'Copy link'}: ${questionText(l.question)}`}
              style={styles.linkButton}
              onPress={() => void copyLink(l.code).then((ok) => { setCopied(ok ? l.code : null); setByHand(ok ? null : l.code); })}>
              <Text style={[typography.labelM, { color: c.primary }]}>{copied === l.code ? 'Copied' : 'Copy link'}</Text>
            </Pressable>
          </View>
          {byHand === l.code ? <CopyByHand code={l.code} /> : null}
        </View>
      ))}
    </Card>
  );
}

/** What someone built up under the seven-friend program. Nothing at all for anyone who has none. */
function EarlierReferrals({ passes }: { passes: MyPasses }) {
  const c = useTheme();
  const { data: mine } = useQuery({ queryKey: ['referrals-mine'], queryFn: () => referralsApi.mine() });
  const redeem = useRedeem();
  if (!mine) return null;
  const owed = mine.referralsOwed ?? 0;
  const any = mine.referrals.length > 0 || mine.walletBalance > 0 || mine.premiumMilestoneCounter > 0 || owed > 0;
  return (
    <>
      <GrantsCard grants={mine.grants} />
      {/* A pass is for a first statement; an older referral code still works after it. */}
      {mine.canApplyCode && !passes.received ? (passes.blockedReason !== 'STATEMENT' ? <FriendCodeCard /> : (
        <FriendCodeCard title="Have a code from a friend?" label="Friend's code"
          text="Enter the code from their pass, or an older referral code. You can only use one." />
      )) : null}
      {any ? (
        <>
          <Heading text="Earlier referrals" />
          <MilestoneRow label="Plus" counter={mine.premiumMilestoneCounter} threshold={REFERRAL_MILESTONE} owed={owed} {...redeem} />
          {mine.walletBalance > 0 ? (
            <Text style={[typography.bodyM, { color: c.muted }]}>{`Earned from referrals: ${fmtCurrency(mine.walletBalance)}`}</Text>
          ) : null}
          {mine.referrals.length > 0 ? <ReferralList referrals={mine.referrals} /> : null}
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.lg },
  under: { marginTop: spacing.xs },
  group: { gap: spacing.md },
  choices: { gap: spacing.sm },
  choice: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: spacing.sm,
    borderWidth: 1, borderRadius: radius.md,
  },
  dot: { width: 20, height: 20, borderRadius: 10 },
  // TextField keeps an empty line under itself for an error this field never has.
  nameHelp: { marginTop: -14 },
  buttons: { gap: 12 },
  terms: { borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: spacing.md, gap: 12 },
  term: { flexDirection: 'row', gap: 10 },
  termName: { width: 84 },
  card: { gap: 12 },
  link: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  linkButton: { minHeight: 44, justifyContent: 'center' },
});
