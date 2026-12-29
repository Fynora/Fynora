import { useEffect, useState } from 'react';
import {
  AccessibilityInfo, Animated, Image, Linking, Platform, Pressable, 
  Share, StyleSheet, Text, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Card } from '../components/Card';
import {
  FriendCodeCard, GrantsCard, MilestoneRow, REFERRAL_MILESTONE, ReferralList, useRedeem,
} from '../components/referralParts';
import { MetricTile } from '../components/AccountUI';
import { passApi, referralsApi } from '../api/endpoints';
import { useTransientFlag } from '../lib/useTransientFlag';
import { fmtCurrency } from '../lib/format';
import { safeStorage } from '../lib/safeStorage';
import { hapticSuccess } from '../lib/haptics';
import { useLargeFontScale } from '../lib/useLargeFontScale';
import { visiblePlanCode } from '../lib/planDisplay';
import { linkToShare } from '../lib/webUrl';
import { radius, spacing, useTheme } from '../theme';
import { useGlassSurfaceStyle } from '../components/GlassSurface';
import { GlassScreen } from '../components/GlassScreen';
import { LoadFailed } from '../components/LoadFailed';
import { SealedPassScreen } from '../sealed-pass/SealedPassScreen';
import { ReferralsSkeleton } from '../components/skeletons/ScreenSkeletons';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';

const STEPS: { icon: keyof typeof Ionicons.glyphMap; label: string; caption: string }[] = [
  { icon: 'share-social-outline', label: 'Share your code', caption: 'Send it to a friend' },
  { icon: 'person-add-outline', label: 'They sign up', caption: 'Using your code' },
  { icon: 'people-outline', label: 'Track it here', caption: 'Your referrals are listed below' },
];

// The code itself stays the primary, always-works instruction. The link after it is the web app's
// /register with the code, which works for everyone: in a browser the sign-up page fills in the
// code, and on a phone with Fynora installed the OS hands the https link to the app
// (appLinks.config.js claims /register), where useReferralDeepLink opens Register with the code
// filled in. It used to be finora://register, a custom scheme that did nothing without the app.
function shareMessage(code: string) {
  return `Join me on Fynora. Use my referral code ${code} when you sign up: ${linkToShare(`/register?ref=${encodeURIComponent(code)}`)}`;
}

const HERO_ILLUSTRATION = require('../../assets/illustrations/refer-earn-hero.png');
export const HERO_ASPECT_RATIO = 1300 / 620;

/**
 * Deep-links straight into WhatsApp/SMS/Mail rather than the generic OS share sheet -- these are
 * fixed brand/system colors, not theme tokens, the same way a WhatsApp or Gmail icon stays its own
 * color in every app that shows one, light or dark.
 *
 * No `canOpenURL` pre-check for any of these, WhatsApp included. `canOpenURL` only answers
 * accurately for a scheme declared in iOS's `LSApplicationQueriesSchemes` (Info.plist) or
 * Android's manifest `<queries>` -- neither is declared for `whatsapp:` in app.config.ts, so
 * `canOpenURL('whatsapp://...')` returns false unconditionally, even with WhatsApp installed
 * (this was tried first and was a real, confirmed bug: the WhatsApp button silently always fell
 * through to the generic share sheet). `openURL` itself carries no such restriction on either
 * platform -- it just rejects if nothing can handle the URL -- so attempting it directly and
 * catching that rejection is both simpler and actually correct, with no native config to add or
 * rebuild to ship it.
 */
const CHANNELS: {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  url: (code: string) => string;
}[] = [
  { key: 'whatsapp', label: 'WhatsApp', icon: 'logo-whatsapp', color: '#25D366',
    url: (code) => `whatsapp://send?text=${encodeURIComponent(shareMessage(code))}` },
  { key: 'sms', label: 'Messages', icon: 'chatbubble-outline', color: '#0A84FF',
    url: (code) => Platform.OS === 'ios'
      ? `sms:&body=${encodeURIComponent(shareMessage(code))}`
      : `sms:?body=${encodeURIComponent(shareMessage(code))}` },
  { key: 'email', label: 'Email', icon: 'mail-outline', color: '#4C8BF5',
    url: (code) => `mailto:?subject=${encodeURIComponent('Join me on Fynora')}&body=${encodeURIComponent(shareMessage(code))}` },
];

// A grant activates asynchronously via the backend's nightly sweep (design spec section 6.4:
// "fires ... at the moment a grant activates ... not at redemption"), so there's no synchronous
// "just redeemed" moment to hang the animation off of -- this screen has to notice an ACTIVE grant
// it hasn't shown the celebration for yet, whenever it happens to load. Same key/shape as web
// Referrals.tsx's own copy of this mechanism, just backed by SecureStore instead of localStorage.
const SEEN_ACTIVE_GRANTS_KEY = 'finora_seen_active_referral_grants';

/**
 * Mobile equivalent of web's UpgradeCelebration (design spec section 6.4) -- same three beats
 * (Premium: pop/shine + confetti dots; Plus: pop + one shine pass only), built on RN's Animated
 * API since there is no CSS/Web Animations equivalent here. Rendered once, whenever this screen
 * notices a newly-ACTIVE grant -- this is the only mobile call site.
 *
 * Design review (Apple HIG accessibility -- motion sensitivity): this uses RN core's `Animated`
 * API, not Reanimated -- unlike this app's other animated components (AnimatedHealthScoreNumber,
 * AnimatedNumber, ...), which get the OS's reduced-motion setting respected for free because
 * Reanimated's withTiming/withSpring default to ReduceMotion.System. Core Animated has no such
 * default, so without this explicit check the pop/spring, shine sweep, and flying confetti would
 * all still fully play for someone who has Reduce Motion turned on. When it's on, the badge
 * appears at its final state immediately with no confetti, rather than skipping the celebration
 * outright -- the achievement itself is still worth showing, just without the motion.
 */
function MobileUpgradeCelebration({
  tier, c,
}: { tier: 'PLUS' | 'PREMIUM'; c: ReturnType<typeof useTheme> }) {
  const [scale] = useState(() => new Animated.Value(0.3));
  const [opacity] = useState(() => new Animated.Value(0));
  const [shineOpacity] = useState(() => new Animated.Value(0));
  const [confettiDots] = useState(() =>
    tier === 'PREMIUM'
      ? Array.from({ length: 16 }, () => ({
          x: new Animated.Value(0), y: new Animated.Value(0), o: new Animated.Value(1),
        }))
      : [],
  );

  useEffect(() => {
    let cancelled = false;
    // The reduce-motion decision is made entirely inside this callback, after the check
    // resolves, so no animation is ever started only to be raced/overridden by a later
    // "snap to end state" -- setValue() does not stop an in-flight native-driven animation,
    // so starting one before we know the answer would let it keep overwriting the snap for
    // up to 900ms (the confetti duration) on precisely the devices this exists to protect.
    AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (cancelled) return;

      if (reduceMotion) {
        // Snap straight to the end state -- no pop, no shine sweep, no confetti motion.
        opacity.setValue(1);
        scale.setValue(1);
        shineOpacity.setValue(0);
        confettiDots.forEach((dot) => dot.o.setValue(0));
        return;
      }

      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true }),
        Animated.spring(scale, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }),
      ]).start();

      Animated.sequence([
        Animated.timing(shineOpacity, { toValue: 1, duration: 200, useNativeDriver: true }),
        Animated.timing(shineOpacity, { toValue: 0, duration: 400, delay: 300, useNativeDriver: true }),
      ]).start();

      if (tier === 'PREMIUM') {
        confettiDots.forEach((dot) => {
          const angle = Math.random() * Math.PI * 2;
          const dist = 40 + Math.random() * 60;
          Animated.parallel([
            Animated.timing(dot.x, { toValue: Math.cos(angle) * dist, duration: 900, useNativeDriver: true }),
            Animated.timing(dot.y, { toValue: Math.sin(angle) * dist + 60, duration: 900, useNativeDriver: true }),
            Animated.timing(dot.o, { toValue: 0, duration: 900, useNativeDriver: true }),
          ]).start();
        });
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refs are stable, deliberately fires once
  }, [tier]);

  const badgeStyle =
    tier === 'PREMIUM'
      ? { backgroundColor: c.planPremiumBg, borderColor: 'transparent' }
      : { backgroundColor: c.planPlusBg, borderColor: c.planPlusBorder };
  const textColor = tier === 'PREMIUM' ? c.planPremiumText : c.planPlusText;

  return (
    <View style={styles.celebrationStage} testID="upgrade-celebration">
      {confettiDots.map((dot, i) => (
        <Animated.View
          key={i}
          style={[
            styles.confettiDot,
            { backgroundColor: i % 2 === 0 ? '#34A788' : '#98968F', opacity: dot.o },
            { transform: [{ translateX: dot.x }, { translateY: dot.y }] },
          ]}
        />
      ))}
      <Animated.View style={[styles.celebrationBadge, badgeStyle, { opacity, transform: [{ scale }] }]}>
        <Animated.View pointerEvents="none" style={[styles.celebrationShine, { opacity: shineOpacity }]} />
        <Text style={{ fontSize: 13, fontWeight: '700', color: textColor }}>✦ {tier}</Text>
      </Animated.View>
    </View>
  );
}

/**
 * Refer & Earn (mobile) -- started as an MVP port of frontend/src/pages/Referrals.tsx (a code,
 * copy/share, and a count), then given a hero illustration and reward-forward copy per a design
 * reference Sid provided. Now mirrors the web page's real data: a wallet balance, a pending count,
 * and the per-referral list below it (name, status, date, and reward once one is credited).
 *
 * Phase 5: shareMessage() now also includes a `finora://register?ref=CODE` deep link
 * (useReferralDeepLink.ts prefills Register's optional code field from it), but the code itself
 * stays the primary, always-copyable/shareable thing -- unlike an `https://` link (which the OS
 * can open in the app when installed and in a browser when not; see lib/appLinks.ts), this custom
 * scheme has no web fallback, so it silently does nothing for a friend who
 * doesn't have the app installed yet, which is the common case for a first invite. The link is a
 * bonus for someone who already has it, not a replacement for the code a friend can always type
 * into their own Register screen's "Referral code (optional)" field.
 */
function ReferralCodeScreen() {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  // Pressable copy button: glass fill/edge via the hook (a GlassSurface View has no onPress).
  const glass = useGlassSurfaceStyle();
  const insets = useSafeAreaInsets();
  const largeText = useLargeFontScale();
  const [copied, triggerCopied] = useTransientFlag();

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['referrals-mine'],
    queryFn: () => referralsApi.mine(),
  });

  const redeem = useRedeem();

  const [celebratingTier, setCelebratingTier] = useState<'PLUS' | 'PREMIUM' | null>(null);
  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    let dismissTimer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      let seen: string[] = [];
      try {
        seen = JSON.parse((await safeStorage.getItem(SEEN_ACTIVE_GRANTS_KEY)) ?? '[]');
      } catch {
        seen = [];
      }
      const newlyActive = data.grants.find((g) => g.status === 'ACTIVE' && !seen.includes(g.id));
      if (!newlyActive || cancelled) return;
      setCelebratingTier(newlyActive.tier);
      await safeStorage.setItem(SEEN_ACTIVE_GRANTS_KEY, JSON.stringify([...seen, newlyActive.id]));
      dismissTimer = setTimeout(() => setCelebratingTier(null), 3000);
    })();
    return () => {
      cancelled = true;
      if (dismissTimer) clearTimeout(dismissTimer);
    };
  }, [data]);

  async function handleCopy() {
    if (!data?.code) return;
    try {
      await Clipboard.setStringAsync(data.code);
    } catch {
      // Nothing was copied, so nothing says it was -- no "Copied", no haptic -- and the rejection
      // is not left unhandled (this runs as `void handleCopy()`).
      return;
    }
    hapticSuccess();
    triggerCopied();
  }

  async function handleShare() {
    if (!data?.code) return;
    try {
      await Share.share({ message: shareMessage(data.code) });
    } catch {
      // User dismissed the share sheet, or the OS rejected it -- nothing more useful to do than
      // leave the code visible in the field above for a manual copy.
    }
  }

  async function handleChannel(channel: (typeof CHANNELS)[number]) {
    if (!data?.code) return;
    try {
      await Linking.openURL(channel.url(data.code));
    } catch {
      // No app installed to handle this URL (most commonly WhatsApp), or the OS rejected it --
      // same fallback handleShare() itself already falls back to: leave the user with the OS
      // share sheet rather than a dead tap.
      await handleShare();
    }
  }

  if (isLoading) return <Loading />;

  // Only when there is nothing to show: a refetch that fails after a good load keeps the content
  // already on screen (React Query keeps its data) instead of hiding it behind this message.
  if (!data) {
    return (
      <GlassScreen style={styles.centered}>
        <Text style={[styles.message, { color: c.muted }]}>We couldn&apos;t load your referral code.</Text>
        <Pressable
          onPress={() => void refetch()}
          // Design review (Apple HIG / touch-target guidance): a bare 13pt text label with no
          // minimum height was only ~16-18pt tall, well short of the 44pt minimum.
          style={styles.retryButton}
          accessibilityRole="button"
        >
          <Text style={[styles.retry, { color: c.primary }]}>Try again</Text>
        </Pressable>
      </GlassScreen>
    );
  }

  return (
    <GlassScreen style={styles.glassRoot}>
    <TabScrollView contentContainerStyle={padForTabBar([styles.content, { paddingTop: insets.top + spacing.md }], tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}>
      {/* Header hidden (AppTabs.tsx) -- this large title is the screen's own, matching the
          design reference's hero weight rather than the small native-header title used
          elsewhere. */}
      <Text style={[styles.screenTitle, { color: c.ink }]}>Refer &amp; Earn</Text>
      <Text style={[styles.screenSubtitle, { color: c.muted }]}>
        Invite friends to Fynora. When {REFERRAL_MILESTONE} of them subscribe to Plus, you can redeem a month of Plus free.
      </Text>

      {celebratingTier && <MobileUpgradeCelebration tier={visiblePlanCode(celebratingTier)} c={c} />}

      {/* aspectRatio lives on this View, not the Image: on the Image, iOS kept the PNG's
          intrinsic 620pt height and ignored the ratio, rendering a screen-tall crop of the
          illustration (reproduced on a simulator). A View has no intrinsic size to override
          it, and the Image just fills the box. The frame matches the Cards below so the PNG's
          opaque near-white background reads as a banner rather than a hard-edged slab. */}
      <View testID="referral-hero" style={[styles.hero, { borderColor: c.border }]}>
        <Image
          source={HERO_ILLUSTRATION}
          style={styles.heroImage}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          accessible
          accessibilityLabel="Two friends checking Fynora on their phones"
        />
      </View>

      <Card>
        <View style={styles.stepsRow}>
          {STEPS.map((step, i) => (
            <View key={step.label} style={styles.stepGroup}>
              <View style={styles.step}>
                <View style={[styles.stepIcon, { backgroundColor: c.bg /* glass-exempt: code row / step icon / channel icon inside a glass card; opaque bg is its contrast */, borderColor: c.border }]}>
                  <Ionicons name={step.icon} size={16} color={c.primary} />
                </View>
                <Text style={[styles.stepLabel, { color: c.ink }]}>{step.label}</Text>
                <Text style={[styles.stepCaption, { color: c.muted }]}>{step.caption}</Text>
              </View>
              {i < STEPS.length - 1 ? (
                <Ionicons name="chevron-forward" size={14} color={c.border} style={styles.stepArrow} />
              ) : null}
            </View>
          ))}
        </View>
      </Card>

      <Card style={styles.codeCard}>
        <Text style={[styles.cardLabel, { color: c.ink }]}>Your referral code</Text>

        <View style={[styles.codeRow, { backgroundColor: c.bg /* glass-exempt: code row / step icon / channel icon inside a glass card; opaque bg is its contrast */, borderColor: c.border }]}>
          <Text style={[styles.code, { color: c.ink }]} selectable accessibilityLabel={`Referral code ${data.code}`}>
            {data.code}
          </Text>
          <Pressable
            onPress={() => void handleCopy()}
            style={[styles.iconButton, glass]}
            accessibilityRole="button"
            accessibilityLabel={copied ? 'Copied' : 'Copy referral code'}
          >
            <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color={copied ? c.success : c.ink} />
          </Pressable>
        </View>

        <Pressable
          onPress={() => void handleShare()}
          style={[styles.shareButton, { backgroundColor: c.primary }]}
          accessibilityRole="button"
          accessibilityLabel="Share referral code"
        >
          <Ionicons name="share-social-outline" size={16} color={c.onPrimary} />
          <Text style={[styles.shareButtonText, { color: c.onPrimary }]}>Share referral code</Text>
        </Pressable>

        {/* At large text sizes the four labels outgrow a quarter of the row each (measured: they
            ran together and "More" was pushed off-screen), so the row becomes a 2x2 grid. */}
        <View style={[styles.channelRow, largeText && styles.channelGrid]}>
          {CHANNELS.map((channel) => (
            <Pressable
              key={channel.key}
              onPress={() => void handleChannel(channel)}
              style={[styles.channel, largeText && styles.channelInGrid]}
              accessibilityRole="button"
              accessibilityLabel={`Share via ${channel.label}`}
            >
              <View style={[styles.channelIcon, { backgroundColor: channel.color }]}>
                <Ionicons name={channel.icon} size={20} color="#FFFFFF" />
              </View>
              <Text style={[styles.channelLabel, { color: c.muted }]} numberOfLines={1} adjustsFontSizeToFit>{channel.label}</Text>
            </Pressable>
          ))}
          <Pressable
            onPress={() => void handleShare()}
            style={[styles.channel, largeText && styles.channelInGrid]}
            accessibilityRole="button"
            accessibilityLabel="More share options"
          >
            <View style={[styles.channelIcon, { backgroundColor: c.bg /* glass-exempt: code row / step icon / channel icon inside a glass card; opaque bg is its contrast */, borderWidth: 1, borderColor: c.border }]}>
              <Ionicons name="ellipsis-horizontal" size={20} color={c.ink} />
            </View>
            <Text style={[styles.channelLabel, { color: c.muted }]} numberOfLines={1} adjustsFontSizeToFit>More</Text>
          </Pressable>
        </View>
      </Card>

      {data.canApplyCode ? <FriendCodeCard /> : null}

      {/* MetricTile's 45% minWidth is for a wrapping 2-column grid; three of them in this
          non-wrapping row came to 135% of the width and pushed Earned off-screen. So they share
          one row -- except at large text sizes, where a third of the width broke the labels
          mid-word ("FRIE NDS"), so the row wraps and the tiles keep their 45% two-up grid. */}
      <View testID="referral-stats" style={[styles.statsRow, largeText && styles.statsRowWrap]}>
        <MetricTile label="Friends Referred" value={String(data.referrals.length)} style={!largeText && styles.statTile} />
        <MetricTile label="Pending" value={String(data.referrals.filter((r) => r.status === 'SUBSCRIBED').length)} style={!largeText && styles.statTile} />
        <MetricTile label="Earned" value={fmtCurrency(data.walletBalance)} style={!largeText && styles.statTile} />
      </View>

      {/* The one reward: 7 referrals -> a free month of Plus. The API still names this counter
          premiumMilestoneCounter (it used to track a 7-referral Premium reward) so builds already
          on phones keep working; plusMilestoneCounter is always 0 now. This row must always
          render: redemption is self-service and the backend's "Open Fynora to redeem it now"
          push at the 7th referral points here. */}
      <MilestoneRow
        label="Plus" counter={data.premiumMilestoneCounter} threshold={REFERRAL_MILESTONE}
        owed={data.referralsOwed ?? 0} {...redeem}
      />

      <GrantsCard grants={data.grants} />

      {data.referrals.length === 0 ? (
        <Card>
          <Text style={[styles.emptyTitle, { color: c.ink }]}>No referrals yet</Text>
          <Text style={[styles.emptyDesc, { color: c.muted }]}>
            Share your code above — when a friend signs up with it, they&apos;ll show up here.
          </Text>
        </Card>
      ) : (
        <ReferralList referrals={data.referrals} />
      )}
    </TabScrollView>
    </GlassScreen>
  );
}

function Loading() {
  const tabBar = useTabBarSpace();
  const insets = useSafeAreaInsets();
  return (
    <GlassScreen style={styles.glassRoot}>
      <TabScrollView
        contentContainerStyle={padForTabBar([styles.content, { paddingTop: insets.top + spacing.md }], tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
      >
        <ReferralsSkeleton heroAspectRatio={HERO_ASPECT_RATIO} />
      </TabScrollView>
    </GlassScreen>
  );
}

/** The sealed pass while its switch is on, the referral code while it is off. */
export function ReferralsScreen() {
  const { data: passes, isError, refetch } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  if (passes) return passes.enabled ? <SealedPassScreen passes={passes} /> : <ReferralCodeScreen />;
  if (!isError) return <Loading />;
  // Not a guess at either screen: the old one would offer a rule new people no longer get.
  return (
    <GlassScreen style={styles.centered}>
      <LoadFailed variant="screen" message="We couldn't load this page. Please try again." onRetry={() => void refetch()} />
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.sm },
  message: { fontSize: 14, textAlign: 'center' },
  retry: { fontSize: 13, fontWeight: '600' },
  retryButton: { minHeight: 44, justifyContent: 'center' },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },

  screenTitle: { fontSize: 28, fontWeight: '800', letterSpacing: -0.3 },
  // backgroundColor is the illustration's own edge color, not a theme token, so the frame
  // never shows a seam against the image while it loads or at sub-pixel edges.
  hero: {
    width: '100%', aspectRatio: HERO_ASPECT_RATIO,
    borderRadius: radius.lg, borderWidth: 1, overflow: 'hidden', backgroundColor: '#FEFEFE',
  },
  heroImage: { width: '100%', height: '100%' },
  screenSubtitle: { fontSize: 14, marginTop: -4, lineHeight: 19 },

  stepsRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  stepGroup: { flexDirection: 'row', alignItems: 'flex-start', flex: 1 },
  step: { flex: 1, alignItems: 'center', gap: 4 },
  stepIcon: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepLabel: { fontSize: 11, fontWeight: '600', textAlign: 'center' },
  stepCaption: { fontSize: 9.5, textAlign: 'center' },
  stepArrow: { marginTop: 8 },

  codeCard: { gap: spacing.sm },
  cardLabel: { fontSize: 13, fontWeight: '600' },
  codeRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderWidth: 1, borderRadius: radius.md, paddingLeft: spacing.md, paddingRight: spacing.xs, minHeight: 52,
  },
  code: { fontSize: 18, fontWeight: '700', fontFamily: 'monospace', letterSpacing: 1 },
  // Design review (Apple HIG / touch-target guidance): was 40x40, 4pt short of the 44pt minimum
  // this same file already applies to channelIcon below.
  iconButton: {
    width: 44, height: 44, borderRadius: radius.md, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  shareButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderRadius: radius.md, minHeight: 48,
  },
  shareButtonText: { fontSize: 14, fontWeight: '600' },

  statsRow: { flexDirection: 'row', gap: spacing.sm },
  statsRowWrap: { flexWrap: 'wrap' },
  statTile: { minWidth: 0 },

  emptyTitle: { fontSize: 14, fontWeight: '600', marginBottom: 2 },
  emptyDesc: { fontSize: 12.5, lineHeight: 17 },


  channelRow: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: spacing.xs },
  channelGrid: { flexWrap: 'wrap', rowGap: spacing.md },
  channel: { alignItems: 'center', gap: 6 },
  channelInGrid: { width: '50%' },
  channelIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  channelLabel: { fontSize: 10.5 },



  celebrationStage: { alignItems: 'center', justifyContent: 'center', paddingVertical: 12, position: 'relative' },
  confettiDot: { position: 'absolute', width: 5, height: 5, borderRadius: 2.5 },
  celebrationBadge: {
    borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 6, position: 'relative',
  },
  celebrationShine: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.25)', borderRadius: 999,
  },
});
