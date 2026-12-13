import { safeStorage } from './safeStorage';

/**
 * The dashboard's one notice slot: which notice comes first, and which have been shown without an
 * answer for long enough to let the others ahead.
 *
 * What is remembered is kept for each account on this device, so a second account signed in here
 * starts with a clean slate. The account is stored as a short code worked out from its email address,
 * never as the address itself: this outlives the sign-in.
 */
export type NoticeId = 'exitSurvey' | 'gettingStarted' | 'quickSort' | 'activationQuestion' | 'limitedHistory';
/** The days (YYYY-MM-DD) each notice was on screen and left unanswered, up to the number that moves it back. */
export type SeenLog = Partial<Record<NoticeId, string[]>>;

export const NOTICES_KEY = 'finora_dashboard_notices';

// The exit survey is first because it is the rarest, and the only one that runs out.
const ORDER: NoticeId[] = ['exitSurvey', 'gettingStarted', 'quickSort', 'activationQuestion', 'limitedHistory'];
const DAYS_BEFORE_BACK = 3;

const isBehind = (seen: SeenLog, id: NoticeId) => (seen[id]?.length ?? 0) >= DAYS_BEFORE_BACK;

export function orderNotices(available: NoticeId[], seen: SeenLog): NoticeId[] {
  const inOrder = ORDER.filter((id) => available.includes(id));
  return [...inOrder.filter((id) => !isBehind(seen, id)), ...inOrder.filter((id) => isBehind(seen, id))];
}

/** Three days count, not three visits: the same day is counted once. */
export function noteSeen(log: SeenLog, id: NoticeId, today: string): SeenLog {
  const days = log[id] ?? [];
  return days.includes(today) || days.length >= DAYS_BEFORE_BACK ? log : { ...log, [id]: [...days, today] };
}

export function clearSeen(log: SeenLog, id: NoticeId): SeenLog {
  const rest = { ...log };
  delete rest[id];
  return rest;
}

/** FNV-1a, 32 bits: enough to tell the accounts of one browser apart. */
function accountCode(email: string | null): string {
  let hash = 0x811c9dc5;
  for (const char of (email ?? '').toLowerCase()) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  return (hash >>> 0).toString(36);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readAll(): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(safeStorage.getItem(NOTICES_KEY) ?? '{}');
    return isObject(stored) ? stored : {};
  } catch {
    return {};
  }
}

export function readSeen(email: string | null): SeenLog {
  const mine = readAll()[accountCode(email)];
  if (!isObject(mine)) return {};
  return Object.fromEntries(ORDER
    .filter((id) => Array.isArray(mine[id]) && (mine[id] as unknown[]).every((day) => typeof day === 'string'))
    .map((id) => [id, mine[id]])) as SeenLog;
}

export function writeSeen(email: string | null, log: SeenLog): void {
  safeStorage.setItem(NOTICES_KEY, JSON.stringify({ ...readAll(), [accountCode(email)]: log }));
}
