import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, findNodeHandle, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '../../components/AppModal';
import { GlassSurface } from '../../components/GlassSurface';
import { BIG_TEXT_MAX_SCALE } from '../../components/moneyFlow/HeroText';
import { spokenStatementTitle } from '../../lib/statementName';
import { fullName, rowName } from '../../lib/statementRows';
import type { Entry } from '../../lib/statementScreen';
import { spanText } from '../../lib/statementTimeline';
import { radius, spacing, typography, useTheme } from '../../theme';
import { GapFace } from './GapFace';
import { ImportAgainFace } from './ImportAgainFace';
import { PlusFace } from './PlusFace';
import { IconButton, useStacked } from './SheetParts';
import { StatementFace } from './StatementFace';
import type { StatementActions } from './useStatementActions';
import type { StatementScreen } from './useStatementScreen';

type Face = 'details' | 'again' | 'plus';
/** How long the sheet takes to slide away. */
export const SHEET_CLOSE_MS = 350;

/**
 * A statement or a gap, from the bottom of the screen. Importing again and the page about Plus take the
 * place of what is in it: a second sheet on top of this one has failed on iPhones before.
 */
export function StatementSheet({ screen, actions, onClosed }: {
  screen: Pick<StatementScreen, 'open' | 'previous' | 'next' | 'openStatement' | 'dates'>;
  actions: StatementActions;
  /** The sheet has gone from the screen. */
  onClosed: () => void;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const { open } = screen;
  const id = open?.kind === 'statement' ? open.statement.id : null;
  const face: Face = id !== null && actions.again?.statementId === id ? 'again' : id !== null && actions.plusFor === id ? 'plus' : 'details';

  // Kept while it slides away, so it does not empty on the way out.
  const [shown, setShown] = useState<{ entry: Entry; face: Face } | null>(null);
  if (open && (shown?.entry !== open || shown.face !== face)) setShown({ entry: open, face });

  const title = useRef<React.ComponentRef<typeof Text>>(null);
  const focusTitle = useCallback(() => {
    const node = findNodeHandle(title.current);
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
  }, []);
  const isOpen = open !== null;
  useEffect(() => { if (isOpen) focusTitle(); }, [isOpen, face, focusTitle]);

  const closed = useRef(onClosed);
  useEffect(() => { closed.current = onClosed; }, [onClosed]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (isOpen) { wasOpen.current = true; return; }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const timer = setTimeout(() => closed.current(), SHEET_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [isOpen]);

  // The arrows keep the focus, so what they opened has to be said. Android says it from the live region.
  const name = open ? (open.kind === 'gap' ? `No statement, ${spanText(open.gap.start, open.gap.end)}` : spokenStatementTitle(rowName(open.statement))) : null;
  const go = (step: (() => void) | null) => { stepped.current = true; step?.(); };
  const stepped = useRef(false);
  useEffect(() => {
    if (!stepped.current || name === null) return;
    stepped.current = false;
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(name);
  }, [name]);

  const stacked = useStacked();
  if (!shown) return null;
  const { entry } = shown;
  const busy = actions.busyId !== null;
  const back = shown.face === 'again' ? actions.endAgain : shown.face === 'plus' ? actions.endPlus : null;
  const backButton = back ? <IconButton icon="chevron-back" label="Back" onPress={back} disabled={busy} /> : null;
  const close = () => { if (!busy) actions.closeAll(); };
  const when = entry.kind === 'statement' ? screen.dates.get(entry.statement.id) : undefined;

  let heading: string;
  let sub: string;
  if (entry.kind === 'gap') {
    heading = 'No statement here';
    sub = `${entry.group.accountName}, ${spanText(entry.gap.start, entry.gap.end)}`;
  } else if (shown.face === 'details') {
    heading = rowName(entry.statement);
    sub = `${entry.group.accountName}${when ? `, ${when.approximate ? 'about ' : ''}${spanText(when.start, when.end)}` : ''}`;
  } else {
    heading = shown.face === 'again' ? 'Import this file again?' : 'Fynora summary is part of Plus';
    sub = fullName(entry.statement, entry.group);
  }

  return (
    <AppModal visible={isOpen} transparent animationType="slide" onShow={focusTitle} onRequestClose={() => { if (!busy) (back ?? close)(); }}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable style={styles.backdrop} onPress={close} accessible={false} testID="sheet-backdrop" />
        <GlassSurface testID="statement-sheet" accessibilityViewIsModal style={[styles.sheet, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View testID="sheet-header" style={[styles.header, stacked && styles.stacked]}>
            {back && !stacked ? backButton : null}
            <View style={stacked ? null : styles.flex}>
              <Text
                ref={title} accessibilityRole="header" accessibilityLiveRegion="polite" accessibilityLabel={spokenStatementTitle(heading)}
                maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.cardTitle, { color: c.ink }]}
              >
                {heading}
              </Text>
              <Text accessibilityLabel={spokenStatementTitle(sub)} maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.bodyS, { color: c.mutedInk }]}>{sub}</Text>
            </View>
            <View style={[styles.buttons, stacked && styles.buttonsAbove]}>
              {back && stacked ? backButton : null}
              {back ? null : (
                <>
                  <IconButton icon="chevron-back" label="Statement before" onPress={() => go(screen.previous)} disabled={busy || !screen.previous} />
                  <IconButton icon="chevron-forward" label="Statement after" onPress={() => go(screen.next)} disabled={busy || !screen.next} />
                </>
              )}
              <IconButton icon="close" label="Close" onPress={close} disabled={busy} />
            </View>
          </View>
          {entry.kind === 'gap' ? <GapFace entry={entry} onImport={actions.importStatement} />
            : shown.face === 'plus' ? <PlusFace onPlans={actions.showPlans} />
              : shown.face === 'again' ? (
                <ImportAgainFace
                  needsPassword={actions.again?.needsPassword ?? false} wrong={actions.again?.wrong ?? false} error={actions.again?.error ?? null}
                  busy={busy} onImport={(password) => void actions.importAgain(entry.statement, password)}
                />
              ) : (
                <StatementFace
                  // Another statement starts at its top, with its first five transactions.
                  key={entry.statement.id} entry={entry} dates={screen.dates} actions={actions} live={isOpen} onChoose={screen.openStatement}
                />
              )}
        </GlassSurface>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: {
    maxHeight: '90%', borderTopLeftRadius: radius.hero, borderTopRightRadius: radius.hero,
    paddingHorizontal: spacing.md, paddingTop: spacing.ms,
  },
  header: { flexDirection: 'row', alignItems: 'center', marginRight: -spacing.sm, marginBottom: spacing.sm },
  // At big text the heading is fixed above what scrolls, so it gets the full width and the buttons go over it.
  stacked: { flexDirection: 'column-reverse', alignItems: 'stretch' },
  buttons: { flexDirection: 'row' },
  buttonsAbove: { justifyContent: 'flex-end' },
});
