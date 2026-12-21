import { describe, expect, it } from 'vitest';
import { spokenStatementTitle, statementSubtitle, statementTitle } from './statementName';

describe('statementName', () => {
  it("uses Fynora's name when the server sends one", () => {
    const s = { displayTitle: 'Axis Credit Card \u2022\u20221234', displaySubtitle: 'Nov 2026 statement', fileName: 'x.pdf' };
    expect(statementTitle(s)).toBe('Axis Credit Card \u2022\u20221234');
    expect(statementSubtitle(s)).toBe('Nov 2026 statement');
  });

  it('falls back to the uploaded name, with no second line, when there is no Fynora name', () => {
    // An older server, or a statement the server cannot name (no account row).
    expect(statementTitle({ displayTitle: null, displaySubtitle: 'Nov 2026 statement', fileName: 'x.pdf' })).toBe('x.pdf');
    expect(statementSubtitle({ displayTitle: null, displaySubtitle: 'Nov 2026 statement', fileName: 'x.pdf' })).toBeNull();
    expect(statementTitle({ fileName: 'x.pdf' })).toBe('x.pdf');
    expect(statementTitle({ displayTitle: '  ', fileName: null })).toBe('Statement');
  });

  it('speaks the masked digits as "ending", and leaves other names alone', () => {
    expect(spokenStatementTitle('Axis Credit Card \u2022\u20221234')).toBe('Axis Credit Card ending 1234');
    expect(spokenStatementTitle('Axis Savings \u2022\u20220123')).toBe('Axis Savings ending 0123');
    expect(spokenStatementTitle('statement.pdf')).toBe('statement.pdf');
  });
});
