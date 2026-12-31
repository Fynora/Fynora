import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { FaceSheet } from '../../components/sheet/FaceSheet';
import { IconButton } from '../../components/sheet/SheetParts';
import { spokenStatementTitle } from '../../lib/statementName';
import { fullName, rowName } from '../../lib/statementRows';
import type { Entry } from '../../lib/statementScreen';
import { spanText } from '../../lib/statementTimeline';
import { GapFace } from './GapFace';
import { ImportAgainFace } from './ImportAgainFace';
import { PlusFace } from './PlusFace';
import { StatementFace } from './StatementFace';
import type { StatementActions } from './useStatementActions';
import type { StatementScreen } from './useStatementScreen';

type Face = 'details' | 'again' | 'plus';

/**
 * A statement or a gap, from the bottom of the screen. Importing again and the page about Plus take the
 * place of what is in it.
 */
export function StatementSheet({ screen, actions, onClosed }: {
  screen: Pick<StatementScreen, 'open' | 'previous' | 'next' | 'openStatement' | 'dates'>;
  actions: StatementActions;
  /** The sheet has gone from the screen. */
  onClosed: () => void;
}) {
  const { open } = screen;
  const id = open?.kind === 'statement' ? open.statement.id : null;
  const face: Face = id !== null && actions.again?.statementId === id ? 'again' : id !== null && actions.plusFor === id ? 'plus' : 'details';

  // Kept while it slides away, so it does not empty on the way out.
  const [shown, setShown] = useState<{ entry: Entry; face: Face } | null>(null);
  if (open && (shown?.entry !== open || shown.face !== face)) setShown({ entry: open, face });

  // The arrows keep the focus, so what they opened has to be said. Android says it from the live region.
  const name = open ? (open.kind === 'gap' ? `No statement, ${spanText(open.gap.start, open.gap.end)}` : spokenStatementTitle(rowName(open.statement))) : null;
  const go = (step: (() => void) | null) => { stepped.current = true; step?.(); };
  const stepped = useRef(false);
  useEffect(() => {
    if (!stepped.current || name === null) return;
    stepped.current = false;
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(name);
  }, [name]);

  if (!shown) return null;
  const { entry } = shown;
  const busy = actions.busyId !== null;
  const back = shown.face === 'again' ? actions.endAgain : shown.face === 'plus' ? actions.endPlus : null;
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
    <FaceSheet
      open={open !== null} faceKey={shown.face} busy={busy} back={back} onClose={actions.closeAll} onClosed={onClosed} testID="statement-sheet"
      heading={heading} spokenHeading={spokenStatementTitle(heading)} sub={sub} spokenSub={spokenStatementTitle(sub)}
      actions={back ? null : (
        <>
          <IconButton icon="chevron-back" label="Statement before" onPress={() => go(screen.previous)} disabled={busy || !screen.previous} />
          <IconButton icon="chevron-forward" label="Statement after" onPress={() => go(screen.next)} disabled={busy || !screen.next} />
        </>
      )}
    >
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
              key={entry.statement.id} entry={entry} dates={screen.dates} actions={actions} live={open !== null} onChoose={screen.openStatement}
            />
          )}
    </FaceSheet>
  );
}
