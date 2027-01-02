import { useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { NoteWithoutUnlockSwitch, useNoteWithoutUnlockOn } from '../components/notes/NoteWithoutUnlockSwitch';
import { hapticSuccess } from '../lib/haptics';
import { useTransientFlag } from '../lib/useTransientFlag';
import { TabScrollView } from '../navigation/TabScroll';
import { parseAppPathDeepLink } from '../navigation/useAppPathDeepLink';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { radius, spacing, typography, useTheme } from '../theme';

/** The store build's link. A development build has a scheme of its own ("finora-dev"). */
const STORE_LINK = 'finora://app/note';

/**
 * The link a Shortcut opens to land on the typing screen: this build's own scheme, then the page. It
 * names the page and nothing else. Worked out when asked for and not when the file loads, because
 * expo-linking reads the app's settings to find the scheme and throws when it cannot, and this file is
 * loaded with the tabs. Whatever comes back is put through the app's own reader of links, so the
 * page never hands out a link the app would not open on the typing screen.
 */
export function quickNoteAppLink(): string {
  try {
    const link = Linking.createURL('app/note');
    return parseAppPathDeepLink(link)?.screen === 'QuickNote' ? link : STORE_LINK;
  } catch {
    return STORE_LINK;
  }
}

/**
 * The Shortcuts app changed with iOS 27. A new shortcut there opens on a page that asks for the shortcut
 * in words, with no "Add Action" on it: the list of actions is behind Edit, and is searched. Seen on an
 * iPhone simulator running iOS 27.0 on 31 December 2026. A real iPhone on a later iOS 27, followed on
 * 1 January 2027, opened straight on the search box with no Edit, so Edit is named as something that may
 * be there.
 *
 * That real iPhone is also where the rest of the newer wording comes from: the link goes into the faint
 * word "URL" in the action's row, which is easy to miss; the name is changed from the menu under the name
 * at the top, where the word is "Rename"; and Back Tap keeps shortcuts on a page of their own, "Shortcuts",
 * left by the tick at its top. The Settings path itself was as written. Earlier versions were not looked
 * at, and keep the wording they had.
 */
const SHORTCUTS_CHANGED_AT = 27;

/** In order: the person does these once, on their own iPhone. The first has the link under it. */
function steps(): string[] {
  // "27.0" on an iPhone. Anything that cannot be read counts as an earlier version.
  const newer = Number.parseInt(String(Platform.Version), 10) >= SHORTCUTS_CHANGED_AT;
  return [
    'Copy this link.',
    newer
      ? 'Open the Shortcuts app and tap +. If you see Edit, tap it. Then search for Open URLs and tap it.'
      : 'Open the Shortcuts app. Tap +, then Add Action, and choose Open URLs.',
    newer
      ? 'Tap the word URL and paste the link. Then tap the name at the top, tap Rename, and call it Fynora note.'
      : 'Paste the link. Name the shortcut Fynora note.',
    newer
      ? 'Open Settings, then Accessibility, Touch, Back Tap. Tap Double Tap, then Shortcuts, then Fynora note, and tap the tick at the top.'
      : 'Open Settings, then Accessibility, Touch, Back Tap. Choose Double Tap, then Fynora note.',
    'Now tap the back of your iPhone twice to write a note.',
  ];
}

/**
 * How to open Quick note by tapping the back of an iPhone twice. Back Tap is an iPhone setting that
 * runs a Shortcut, and only the person can make one, so this page hands over the link and the steps.
 * Reached from the typing screen, on iPhone only. Nothing about any note is on it.
 * Design: docs/superpowers/specs/2026-12-31-quick-note-design.md.
 *
 * Under the steps is the switch "Write notes without unlocking" (design 2027-01-02), the same one as in
 * Settings > Security: two taps on the back are of little use if Face ID comes first every time, and
 * this is the page a person is on when they find that out. While it is off the page says that Fynora
 * still asks for the PIN or Face ID.
 */
export function QuickNoteShortcutScreen() {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const link = useMemo(() => quickNoteAppLink(), []);
  const [copied, showCopied] = useTransientFlag();
  const [failed, setFailed] = useState(false);
  const withoutUnlock = useNoteWithoutUnlockOn();

  async function copy() {
    let done = false;
    try {
      done = await Clipboard.setStringAsync(link);
    } catch {
      // The phone refused. Nothing was copied, so nothing says it was.
    }
    setFailed(!done);
    if (!done) return;
    hapticSuccess();
    showCopied();
  }

  return (
    <GlassScreen style={styles.screen}>
      <TabScrollView
        testID="shortcut-page"
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
      >
        <Text style={[typography.screenTitle, { color: c.ink }]} accessibilityRole="header">Open Quick note faster</Text>
        <Card style={styles.steps}>
          {steps().map((words, index) => (
            <View key={words} style={styles.step}>
              {/* Read as one line. The link and its button sit outside it, so each can be reached. */}
              <View testID={`shortcut-step-${index + 1}`} accessible accessibilityLabel={`Step ${index + 1}. ${words}`} style={styles.line}>
                <View style={[styles.number, { borderColor: c.border }]}>
                  <Text maxFontSizeMultiplier={1.4} style={[typography.labelM, { color: c.ink }]}>{index + 1}</Text>
                </View>
                <Text style={[typography.bodyM, styles.words, { color: c.ink }]}>{words}</Text>
              </View>
              {index === 0 ? (
                <View testID={`shortcut-under-${index + 1}`} style={styles.under}>
                  <View style={[styles.link, { borderColor: c.border }]}>
                    <Text selectable style={[typography.bodyM, { color: c.ink }]}>{link}</Text>
                  </View>
                  <View style={styles.copy}>
                    <Button label={copied ? 'Copied' : 'Copy link'} variant="secondary" onPress={() => void copy()} />
                  </View>
                  {failed ? (
                    <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.dangerInk }]}>Not copied. Press and hold the link to copy it.</Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          ))}
        </Card>
        {/* The first time the shortcut runs, the iPhone asks whether it may open the app (seen on the same simulator). */}
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>If your iPhone asks whether the shortcut may open Fynora, tap Allow.</Text>
        {withoutUnlock ? null : (
          <Text style={[typography.bodyM, { color: c.mutedInk }]}>Fynora still asks for your PIN or Face ID first.</Text>
        )}
        <Card>
          <NoteWithoutUnlockSwitch />
        </Card>
      </TabScrollView>
    </GlassScreen>
  );
}

/** The number's circle, and how far the link sits in so it lines up with the words beside the number. */
const NUMBER = 28;

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.md },
  steps: { gap: spacing.md },
  step: { gap: spacing.sm },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  number: { width: NUMBER, height: NUMBER, borderRadius: NUMBER / 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1, paddingTop: 2 },
  under: { marginLeft: NUMBER + spacing.sm, gap: spacing.sm },
  link: { borderWidth: 1, borderRadius: radius.md, paddingVertical: spacing.sm, paddingHorizontal: spacing.ms },
  copy: { alignSelf: 'flex-start' },
});
