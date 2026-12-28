import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ImportJobProgress } from '../../api/endpoints';
import type { AccountStatementGroup } from '../../types';
import { HDFC } from '../../test/importData';
import { UploadBelow } from './UploadBelow';

const statement = (id: string, importedAt: string) => ({ id, fileName: `${id}.pdf`, displayTitle: null, displaySubtitle: null, importedAt, transactionsImported: 12 });
const group = (over: object = {}) => ({
  accountId: 'a1', accountName: 'HDFC', accountType: 'SAVINGS', bank: HDFC, deleted: false, deletedAt: null, primarySource: 'MANUAL',
  statements: [], ...over,
}) as unknown as AccountStatementGroup;
const held = (jobId: string) => ({ jobId, status: 'HELD_FOR_REVIEW' }) as ImportJobProgress;
const draw = (over: Partial<Parameters<typeof UploadBelow>[0]> = {}) =>
  render(<MemoryRouter><UploadBelow groups={[]} jobs={[]} shownJob={null} first={false} {...over} /></MemoryRouter>);

describe('UploadBelow', () => {
  it('the last three added, newest first, never from a deleted account', () => {
    draw({ groups: [
      group({ statements: [statement('one', '2026-10-01T00:00:00Z'), statement('four', '2026-12-04T00:00:00Z'), statement('two', '2026-11-01T00:00:00Z')] }),
      group({ accountId: 'a2', statements: [statement('three', '2026-12-01T00:00:00Z')] }),
      group({ accountId: 'a3', deleted: true, statements: [statement('gone', '2026-12-05T00:00:00Z')] }),
    ] });
    const rows = within(screen.getByRole('region', { name: 'Recently added' })).getAllByRole('listitem');
    expect(rows.map((r) => within(r).getByRole('link').getAttribute('href'))).toEqual(['four', 'three', 'two'].map((id) => `/app/statements?statement=${id}`));
    expect(rows[0]).toHaveTextContent('Added 4 December');
    expect(rows[0]).toHaveTextContent('12 payments');
  });

  it('statements our team is checking, without the one the card is about', () => {
    const { unmount } = draw({ jobs: [held('j1'), held('j2'), held('j3'), { ...held('j4'), status: 'COMPLETED' }], shownJob: 'j1' });
    expect(screen.getByText('Our team is checking 2 statements by hand.')).toBeInTheDocument();
    unmount();
    draw({ jobs: [held('j1')], shownJob: 'j1' });
    expect(screen.queryByText(/checking/)).not.toBeInTheDocument();
  });

  it('three closed questions; before the first statement the card already says how to get one', () => {
    const { container, unmount } = draw();
    expect([...container.querySelectorAll('summary')].map((s) => s.textContent)).toEqual(['How do I get my statement?', 'Which files work?', 'What happens to my statement?']);
    expect(container.querySelector('details[open]')).toBeNull();
    unmount();
    expect(draw({ first: true }).container.querySelectorAll('summary')).toHaveLength(2);
  });
});
