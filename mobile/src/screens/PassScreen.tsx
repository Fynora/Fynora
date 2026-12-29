import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View, type ScrollViewInstance, type TextInstance } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { passApi, type PassPreview } from '../api/endpoints';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { useAuth } from '../context/AuthContext';
import { trackNavigation } from '../lib/trackNavigation';
import { openWebUrl } from '../lib/webUrl';
import type { RootParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';
import { useOnboardingStep } from '../onboarding/OnboardingStepContext';
import { OPENING_MS, PassCard } from '../sealed-pass/PassCard';
import { usePass } from '../sealed-pass/PassProvider';
import { WHAT_FYNORA_IS, dayAndMonth } from '../sealed-pass/passCopy';
import { Term, TermList } from '../sealed-pass/SealedPassScreen';
import { spacing, typography, useTheme } from '../theme';

type OpenPass = PassPreview & { question: NonNullable<PassPreview['question']> };
type Navigation = NavigationProp<RootParamList>;

/**
 * What a friend sees when they tap the link and have the app: a closed envelope, then the question, what
 * each side gets and what the sender may guess, all before anything is asked of them (spec 2026-12-24).
 * The web's version is frontend/src/pages/Pass.tsx. In both the sign-in and the More navigators, so it
 * opens signed in or not (navigation/usePassDeepLink.ts).
 */
export function PassScreen({ route }: { route: { params: { passCode: string } } }) {
  const code = route.params.passCode;
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['pass-preview', code],
    queryFn: () => passApi.preview(code),
    enabled: code !== '',
    // The pass closes once it is claimed; a screen already open must not change under them.
    staleTime: Infinity,
    gcTime: 0,
  });

  if (code === '' || (data && !(data.open && data.question))) return <Unavailable />;
  if (data) return <Envelope pass={data as OpenPass} code={code} />;
  if (isError) {
    return (
      <Page>
        <Title text="We couldn't load your pass" under="Check your connection and try again." />
        <Button label="Try again" loading={isFetching} onPress={() => void refetch()} />
      </Page>
    );
  }
  return (
    <Page>
      <Title text="A question only your statement can answer" under={WHAT_FYNORA_IS} />
      <PassCard closed />
    </Page>
  );
}

function Envelope({ pass, code }: { pass: OpenPass; code: string }) {
  const c = useTheme();
  const [stage, setStage] = useState<'closed' | 'opening' | 'open' | 'later'>('closed');
  const { token } = useAuth();
  const { carry } = usePass();
  const { setLanding } = useOnboardingStep();
  const navigation = useNavigation<Navigation>();
  const reducedMotion = useReducedMotion();
  const heading = useRef<TextInstance>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const friends = pass.senderFirstName ? `${pass.senderFirstName}'s` : "your friend's";

  useEffect(() => {
    if (stage !== 'opening') return;
    const timer = setTimeout(() => setStage('open'), OPENING_MS + 50);
    return () => clearTimeout(timer);
  }, [stage]);
  // The heading says what changed, so that is where a screen reader goes next.
  useEffect(() => {
    if (stage !== 'open' && stage !== 'later') return;
    scroll.current?.scrollTo?.({ y: 0, animated: false });
    if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
  }, [stage]);

  /** Only a count, so it must never get in the way. */
  const tell = (step: 'OPENED' | 'NOT_READY') => { passApi.seen(code, step).catch(() => {}); };

  function start(withStatement: boolean) {
    carry(code);
    if (token === null) {
      // For someone who signs in to an account already set up. A new person picks at the end of setup.
      if (withStatement) setLanding('import');
      navigation.navigate('AuthEntry');
      return;
    }
    // Off this page first: More should not still show a pass that is now in their account.
    navigation.goBack();
    if (withStatement) {
      trackNavigation('import-statement', 'contextual');
      navigation.navigate('Import');
    }
  }

  if (stage === 'closed' || stage === 'opening') {
    const closed = stage === 'closed';
    return (
      <Page>
        <Title text={`${pass.senderFirstName || 'A friend'} sealed a question for you`} under={WHAT_FYNORA_IS} />
        <PassCard closed={closed} question={pass.question} from={pass.senderFirstName} days={pass.friendDays}
          onOpen={closed ? () => { tell('OPENED'); setStage(reducedMotion ? 'open' : 'opening'); } : undefined} />
        <Text style={[typography.bodyM, styles.centre, { color: c.muted, opacity: closed ? 1 : 0 }]}>Tap the envelope to open it.</Text>
      </Page>
    );
  }

  const card = <PassCard question={pass.question} from={pass.senderFirstName} days={pass.friendDays} />;
  if (stage === 'later') {
    return (
      <Page scrollRef={scroll}>
        {card}
        <Title titleRef={heading} text="No problem, your pass will wait" under={`Use it any day until ${dayAndMonth(pass.lastDay)}.`} />
        <Card style={styles.card}>
          <Title small text="Get your statement" under="Your bank's app or website has it. A PDF with a password is fine." />
          <Button label="Show me how for my bank" variant="secondary" onPress={() => openWebUrl('/banks')} />
        </Card>
        <Title small text="Come back in either way" under={token === null
          ? `Tap ${friends} link again. Or join now, and the pass will wait in your account.`
          : `Tap ${friends} link again. Or keep the pass in your account.`} />
        <View style={styles.buttons}>
          <Button label={token === null ? 'Join now, add it later' : 'Keep it in my account'} onPress={() => start(false)} />
          <Button label="I have my statement now" variant="secondary" onPress={() => setStage('open')} />
        </View>
      </Page>
    );
  }

  return (
    <Page scrollRef={scroll}>
      {card}
      <Title titleRef={heading} text="Find out from your own statement"
        under="Add one bank statement, of any length. Fynora works out the answer, and only you see it." />
      <View style={styles.buttons}>
        <Button label="I have my statement" onPress={() => start(true)} />
        <Button label="I don't have it yet" variant="secondary" onPress={() => { tell('NOT_READY'); setStage('later'); }} />
        <Text style={[typography.bodyM, { color: c.muted }]}>
          No bank login and no payment details. Some statements need a person to check them, for up to 48 hours.
        </Text>
      </View>
      <TermList>
        <Term term="You get">{`${pass.friendDays} days of Plus when you save your first statement. It ends by itself.`}</Term>
        <Term term={pass.senderFirstName || 'Your friend'}>
          {`${pass.senderDays
            ? `Gets ${pass.senderDays} days of Plus too, so they may guess it was you.`
            : 'Is told that a pass was used, so they may guess it was you.'} They never see your statement or your answer.`}
        </Term>
      </TermList>
    </Page>
  );
}

/** One answer for every reason (used, too old, sent by themselves, never existed): the link must not tell a
 *  stranger which. Someone who already put it in their account is led to it. */
function Unavailable() {
  const c = useTheme();
  const { token } = useAuth();
  const navigation = useNavigation<Navigation>();
  const { data } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine(), enabled: token !== null });
  const got = token !== null ? data?.received : null;
  let next: ReactNode = (
    <Button label="Go to Home" onPress={() => {
      trackNavigation('home', 'contextual');
      navigation.goBack();
      navigation.navigate('Home');
    }} />
  );
  if (token === null) next = <Button label="Sign in or join" onPress={() => navigation.navigate('AuthEntry')} />;
  else if (got) {
    next = (
      <View style={styles.buttons}>
        <Text style={[typography.bodyM, { color: c.ink }]}>You already have a pass in your account.</Text>
        {got.used ? (
          <Button label="See your answer" onPress={() => navigation.navigate('More', { screen: 'PassAnswer', initial: false })} />
        ) : (
          <Button label="Add your statement" onPress={() => {
            trackNavigation('import-statement', 'contextual');
            navigation.goBack();
            navigation.navigate('Import');
          }} />
        )}
      </View>
    );
  }
  return (
    <Page>
      <Title text="This pass can't be opened"
        under="It may have been used already, or its last day has passed. You can ask your friend for a new one." />
      <PassCard closed />
      {next}
    </Page>
  );
}

function Page({ children, scrollRef }: { children: ReactNode; scrollRef?: React.RefObject<ScrollViewInstance | null> }) {
  const tabBar = useTabBarSpace();
  const insets = useSafeAreaInsets();
  return (
    <GlassScreen style={styles.flex}>
      <TabScrollView ref={scrollRef} scrollIndicatorInsets={{ bottom: tabBar }}
        // Before signing in there is no tab bar, only the phone's own bottom edge.
        contentContainerStyle={padForTabBar([styles.content, { paddingBottom: spacing.xl + (tabBar > 0 ? 0 : insets.bottom) }], tabBar)}>
        {children}
      </TabScrollView>
    </GlassScreen>
  );
}

function Title({ text, under, small, titleRef }: {
  text: string; under: string; small?: boolean; titleRef?: React.RefObject<TextInstance | null>;
}) {
  const c = useTheme();
  return (
    <View>
      <Text ref={titleRef} accessibilityRole="header" style={[small ? typography.cardTitle : typography.screenTitle, { color: c.ink }]}>{text}</Text>
      <Text style={[typography.bodyM, styles.under, { color: c.muted }]}>{under}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing.md, gap: spacing.lg },
  centre: { textAlign: 'center' },
  under: { marginTop: spacing.xs },
  card: { gap: spacing.md },
  buttons: { gap: 12 },
});
