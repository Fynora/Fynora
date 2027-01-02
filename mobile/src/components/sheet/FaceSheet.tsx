import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, findNodeHandle, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardVisible } from '../../lib/useKeyboardVisible';
import { radius, spacing, typography, useTheme } from '../../theme';
import { AppModal } from '../AppModal';
import { GlassSurface } from '../GlassSurface';
import { BIG_TEXT_MAX_SCALE } from '../moneyFlow/HeroText';
import { IconButton, useSheetBottom, useStacked } from './SheetParts';

/** How long the sheet takes to slide away. */
export const SHEET_CLOSE_MS = 350;

/**
 * A sheet from the bottom of the screen whose content is replaced, one face at a time: a second sheet on
 * top of this one has failed on iPhones before.
 *
 * It keeps drawing what it is given while it slides away, so give it the last content until then, or it
 * empties on the way out.
 */
export function FaceSheet({ open, leading, heading, spokenHeading, sub, spokenSub, faceKey, busy, back, onClose, onClosed, actions, testID, children }: {
  open: boolean;
  /** A picture beside the title. A screen reader skips it. */
  leading?: ReactNode;
  heading: string;
  spokenHeading?: string;
  sub?: string;
  spokenSub?: string;
  /** Which face it shows. When it changes, a screen reader goes to the title. */
  faceKey: string;
  /** It cannot be left while this is true. */
  busy: boolean;
  /** To the face before this one, or null on the first. */
  back: (() => void) | null;
  onClose: () => void;
  /** The sheet has gone from the screen. */
  onClosed: () => void;
  /** Buttons to the left of Close. */
  actions?: ReactNode;
  testID: string;
  children: ReactNode;
}) {
  const c = useTheme();
  const bottom = useSheetBottom();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardVisible();
  const stacked = useStacked();

  const title = useRef<React.ComponentRef<typeof Text>>(null);
  const focusTitle = useCallback(() => {
    const node = findNodeHandle(title.current);
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
  }, []);
  useEffect(() => { if (open) focusTitle(); }, [open, faceKey, focusTitle]);

  const closed = useRef(onClosed);
  useEffect(() => { closed.current = onClosed; }, [onClosed]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) { wasOpen.current = true; return; }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const timer = setTimeout(() => closed.current(), SHEET_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open]);

  const close = () => { if (!busy) onClose(); };
  const picture = leading ? (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={stacked ? styles.pictureAbove : styles.picture}>{leading}</View>
  ) : null;
  const backButton = back ? <IconButton icon="chevron-back" label="Back" onPress={back} disabled={busy} /> : null;

  return (
    <AppModal visible={open} transparent animationType="slide" onShow={focusTitle} onRequestClose={() => { if (!busy) (back ?? onClose)(); }}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable style={styles.backdrop} onPress={close} accessible={false} testID="sheet-backdrop" />
        {/* A hardware keyboard shows only a toolbar, yet the sheet is still lifted off the bottom. */}
        {keyboard ? <View testID="sheet-floor" style={[styles.floor, { height: insets.bottom, backgroundColor: c.card /* glass-exempt: it hides the page, so it can't be see-through */ }]} /> : null}
        <GlassSurface testID={testID} accessibilityViewIsModal style={[styles.sheet, { paddingBottom: bottom }]}>
          <View testID="sheet-header" style={[styles.header, stacked && styles.stacked]}>
            {stacked ? null : <>{backButton}{picture}</>}
            <View style={stacked ? null : styles.flex}>
              {/* A new one per spoken title: an iPhone keeps saying the first while the words themselves stay the same. */}
              <Text
                key={Platform.OS === 'ios' ? spokenHeading : undefined} ref={title} accessibilityRole="header" accessibilityLiveRegion="polite" accessibilityLabel={spokenHeading ?? heading}
                maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.cardTitle, { color: c.ink }]}
              >
                {heading}
              </Text>
              {sub ? (
                <Text accessibilityLabel={spokenSub ?? sub} maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.bodyS, { color: c.mutedInk }]}>{sub}</Text>
              ) : null}
            </View>
            <View style={[styles.buttons, stacked && styles.buttonsAbove]}>
              {stacked ? <>{picture}{backButton}</> : null}
              {actions}
              <IconButton icon="close" label="Close" onPress={close} disabled={busy} />
            </View>
          </View>
          {children}
        </GlassSurface>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  floor: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  sheet: {
    maxHeight: '90%', borderTopLeftRadius: radius.hero, borderTopRightRadius: radius.hero,
    paddingHorizontal: spacing.md, paddingTop: spacing.ms,
  },
  header: { flexDirection: 'row', alignItems: 'center', marginRight: -spacing.sm, marginBottom: spacing.sm },
  // At big text the heading is fixed above what scrolls, so it gets the full width and the buttons go over it.
  stacked: { flexDirection: 'column-reverse', alignItems: 'stretch' },
  picture: { marginRight: spacing.ms },
  pictureAbove: { marginRight: 'auto' },
  buttons: { flexDirection: 'row' },
  buttonsAbove: { justifyContent: 'flex-end' },
});
