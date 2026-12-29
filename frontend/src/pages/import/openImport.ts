import type { FreePlanLimitNotice, ReviewAnswers, StagingResult } from '../../api/endpoints';
import type { ReimportNavState } from '../../lib/importNavState';
import type { Account, StagedAccountSection } from '../../types';
import type { CheckedImport } from './CheckStep';
import { startCheck, type CheckState } from './importState';
import { withSavedAnswers } from './savedAnswers';

/** An import that has been read, as the server gave it, ready to be checked. */
export interface OpenedImport {
  sections: StagedAccountSection[];
  checked: CheckedImport;
  limit: FreePlanLimitNotice | null;
  reimport: ReimportNavState | null;
  answers: ReviewAnswers | null;
  /** The revision `answers` were saved with, 0 when none. */
  revision: number;
}

interface Session {
  sessionId: string;
  staging: StagingResult | null;
  sections?: StagedAccountSection[] | null;
  multiAccount?: boolean;
  previousImport?: CheckedImport['previousImport'];
  freePlanLimit?: FreePlanLimitNotice | null;
  approvedAfterReview?: boolean;
  answers?: ReviewAnswers | null;
  answersRevision?: number;
  unreadLines?: number | null;
}

/** A statement with one account is a file with one section. */
const oneSection = (staging: StagingResult): StagedAccountSection => ({
  detectedAccount: staging.detectedAccount, rows: staging.rows, totalParsed: staging.totalParsed, flaggedDuplicates: staging.flaggedDuplicates,
  unparseableRows: staging.unparseableRows ?? [], verification: staging.verification ?? null,
});

export function fromSession(session: Session, keptUntil: string | null): OpenedImport {
  const several = !!session.multiAccount && !!session.sections;
  const sections = several ? session.sections! : [oneSection(session.staging!)];
  return {
    sections,
    checked: {
      sessionId: session.sessionId,
      previousImport: session.previousImport ?? null,
      approvedAfterReview: session.approvedAfterReview === true,
      unreadLines: several ? sections.map((s) => s.unparseableRows?.length || null) : [session.unreadLines ?? (sections[0].unparseableRows.length || null)],
      keptUntil,
    },
    limit: session.freePlanLimit ?? null,
    reimport: null,
    answers: session.answers ?? null,
    revision: session.answersRevision ?? session.answers?.revision ?? 0,
  };
}

export function fromReimport(reimport: ReimportNavState): OpenedImport {
  const section = oneSection(reimport.staging);
  return {
    sections: [section],
    checked: { sessionId: null, previousImport: null, approvedAfterReview: false, unreadLines: [section.unparseableRows.length || null], keptUntil: null },
    limit: null, reimport, answers: null, revision: 0,
  };
}

/** The page's state for it, with the saved answers back in place. `accounts` is null when they could not be loaded. */
export function startFrom(opened: OpenedImport, accounts: Account[] | null, categories: string[]): { state: CheckState; lostAccount: boolean } {
  const state = startCheck({ sections: opened.sections, accounts: accounts ?? [], limit: opened.limit, reimport: opened.reimport });
  return opened.answers ? withSavedAnswers(state, opened.answers, accounts, categories) : { state, lostAccount: false };
}
