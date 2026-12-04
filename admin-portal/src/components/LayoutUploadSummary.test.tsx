import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LayoutUploadSummaryNote, spanWords, uploadSummaryWords } from './LayoutUploadSummary';
import type { LayoutUploadSummary } from '../types';

function summary(over: Partial<LayoutUploadSummary> = {}): LayoutUploadSummary {
  return {
    since: '2026-11-29T10:00:00Z', uploads: 4, failed: 4, fromDeletedAccounts: 0, customers: 1, files: 1,
    newAccounts: 1, importedSince: 0, firstUpload: '2026-11-29T10:00:00Z', lastUpload: '2026-11-29T10:00:47Z',
    offersMade: 0, offersTaken: 0, offerClients: [], ...over,
  };
}

const at = (seconds: number) => new Date(Date.parse('2026-11-29T10:00:00Z') + seconds * 1000).toISOString();

describe('spanWords', () => {
  it('rounds to the nearest unit at each boundary', () => {
    const from = at(0);
    expect(spanWords(from, at(0))).toBe('0 s');
    expect(spanWords(from, at(89))).toBe('89 s');
    expect(spanWords(from, at(90))).toBe('2 min');
    expect(spanWords(from, at(89 * 60))).toBe('89 min');
    expect(spanWords(from, at(90 * 60))).toBe('2 h');
    expect(spanWords(from, at(47 * 3600))).toBe('47 h');
    expect(spanWords(from, at(48 * 3600))).toBe('2 days');
    expect(spanWords(from, at(36 * 3600 * 24))).toBe('36 days');
  });

  it('gives nothing for a missing or unreadable time, and never a negative span', () => {
    expect(spanWords(null, at(5))).toBeNull();
    expect(spanWords(at(5), null)).toBeNull();
    expect(spanWords('not a time', at(5))).toBeNull();
    expect(spanWords(at(10), at(0))).toBe('0 s');
  });
});

describe('uploadSummaryWords', () => {
  it('reads one new customer retrying one file as exactly that', () => {
    expect(uploadSummaryWords(summary())).toEqual({
      headline: '4 uploads since flagged, over 47 s',
      who: '1 customer · 1 file',
      failed: '4 of 4 failed to read',
      flags: ['New account', 'Nothing imported since'],
      offer: null,
    });
  });

  it('counts customers who imported since, and new accounts, across several customers', () => {
    const w = uploadSummaryWords(summary({ uploads: 9, failed: 2, customers: 3, files: 5, newAccounts: 2, importedSince: 1 }));
    expect(w.who).toBe('3 customers · 5 files');
    expect(w.failed).toBe('2 of 9 failed to read');
    expect(w.flags).toEqual(['2 new accounts', '1 of 3 imported since']);
  });

  it('says a lone customer imported since, without the new-account flag for an older account', () => {
    expect(uploadSummaryWords(summary({ newAccounts: 0, importedSince: 1, failed: 0 })).flags).toEqual(['Imported since']);
    expect(uploadSummaryWords(summary({ failed: 0 })).failed).toBeNull();
  });

  it('gives one upload no span, and names uploads from deleted accounts', () => {
    const w = uploadSummaryWords(summary({ uploads: 1, failed: 1, customers: 0, files: 0, newAccounts: 0, fromDeletedAccounts: 1 }));
    expect(w.headline).toBe('1 upload since flagged');
    expect(w.who).toBe('0 customers · 0 files · 1 from deleted accounts');
    expect(w.flags).toEqual([]);
  });

  it('says so when no customer upload was recorded', () => {
    expect(uploadSummaryWords(summary({ uploads: 0, failed: 0, customers: 0, files: 0, newAccounts: 0 })))
      .toEqual({ headline: 'No customer uploads recorded since flagged', who: null, failed: null, flags: [], offer: null });
  });

  it('describes the send-to-team offer and the app builds it went to', () => {
    const w = uploadSummaryWords(summary({ offersMade: 2, offersTaken: 1, offerClients: ['WEB abc1234', 'MOBILE_ANDROID 1.0.0'] }));
    expect(w.offer).toBe('Send-to-team offer: made 2, taken 1 · Web app abc1234, Android app 1.0.0');
    expect(uploadSummaryWords(summary({ offersMade: 1 })).offer).toBe('Send-to-team offer: made 1, taken 0');
  });
});

describe('LayoutUploadSummaryNote', () => {
  it('marks a stuck customer and leaves an informative flag plain', () => {
    render(<LayoutUploadSummaryNote summary={summary()} />);
    expect(screen.getByLabelText('Uploads since flagged')).toHaveTextContent('4 uploads since flagged, over 47 s');
    expect(screen.getByText('Nothing imported since')).toHaveClass('text-warning');
    expect(screen.getByText('New account')).not.toHaveClass('text-warning');
  });

  it('marks "0 of N imported since" as stuck too', () => {
    render(<LayoutUploadSummaryNote summary={summary({ customers: 2, importedSince: 0, newAccounts: 0 })} />);
    expect(screen.getByText('0 of 2 imported since')).toHaveClass('text-warning');
  });
});
