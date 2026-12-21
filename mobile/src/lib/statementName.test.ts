import { spokenStatementTitle, statementSubtitle, statementTitle } from './statementName';

describe('statementName', () => {
  it("uses Fynora's name, then the uploaded name, then a plain word", () => {
    expect(statementTitle({ displayTitle: 'Axis Savings \u2022\u20221234', fileName: 'a.pdf' }))
      .toBe('Axis Savings \u2022\u20221234');
    expect(statementTitle({ displayTitle: '  ', fileName: 'a.pdf' })).toBe('a.pdf');
    expect(statementTitle({ displayTitle: null, fileName: null })).toBe('Statement');
  });

  it('gives a second line only alongside Fynora\'s own title', () => {
    expect(statementSubtitle({ displayTitle: 'Axis Savings', displaySubtitle: 'Nov 2026 statement' }))
      .toBe('Nov 2026 statement');
    expect(statementSubtitle({ displayTitle: null, displaySubtitle: 'Nov 2026 statement', fileName: 'a.pdf' }))
      .toBeNull();
  });

  it('speaks the masked digits as "ending"', () => {
    expect(spokenStatementTitle('Axis Credit Card \u2022\u20221234')).toBe('Axis Credit Card ending 1234');
    expect(spokenStatementTitle('a.pdf')).toBe('a.pdf');
  });
});
