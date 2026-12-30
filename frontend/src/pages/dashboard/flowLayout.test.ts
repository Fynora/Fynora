import { describe, expect, it } from 'vitest';
import { barTotal } from '../../lib/moneyFlow';
import { categoryOf, FLOW_CASES, flowFromCase, flowOf, november } from '../../test/moneyFlowData';
import { barParts, describePart, percent, slotOf } from './flowLayout';

const WIDE = { width: 1030, rem: 16, list: false };
const LIST = { width: 320, rem: 16, list: true };
const names = (flow = november, space = WIDE) => barParts(flow, space).map((p) => p.part.name);
const sum = (flow: typeof november, space: Parameters<typeof barParts>[1]) =>
  barParts(flow, space).reduce((n, p) => n + p.part.shown, 0);

describe('barParts', () => {
  it.each(FLOW_CASES.map((c) => [c.name, c] as const))('%s: parts drawn add up to the bar total', (_, c) => {
    const flow = flowFromCase(c);
    for (const width of [null, 1400, 1030, 700, 300, 60]) {
      expect(sum(flow, { width, rem: 16, list: false }), `${width} wide`).toBe(barTotal(flow) ?? 0);
    }
    expect(sum(flow, LIST), 'as a list').toBe(barTotal(flow) ?? 0);
  });

  it('gives every part its own slot, so a part never jumps when the month changes', () => {
    for (const c of FLOW_CASES) {
      const slots = barParts(flowFromCase(c), WIDE).map((p, i) => slotOf(p.part, i));
      expect(new Set(slots).size).toBe(slots.length);
      expect(slots.every((s) => s >= 0 && s < 8)).toBe(true);
    }
  });

  it('names up to five categories when there is room, and three in a list', () => {
    expect(names(november, { ...WIDE, width: 2400 })).toEqual(
      ['Rent', 'Groceries', 'Dining', 'Shopping', 'Fuel', 'The rest', 'Invested', 'Left over']);
    expect(names(november, LIST)).toEqual(['Rent', 'Groceries', 'Dining', 'The rest', 'Invested', 'Left over']);
  });

  it('puts a category too narrow for its label into The rest', () => {
    const shown = barParts(november, { ...WIDE, width: 900 });
    expect(shown.map((p) => p.part.name)).not.toContain('Fuel');
    expect(shown.every((p) => p.labelled)).toBe(true);
    // Larger text needs more room for the same label.
    expect(barParts(november, { ...WIDE, rem: 32 }).length).toBeLessThan(barParts(november, WIDE).length);
  });

  it('keeps a single leftover category under its own name', () => {
    const flow = flowOf({ result: 'NO_INCOME', shown: { expense: 100000 }, categories: [categoryOf(1, 'Rent', 99800), categoryOf(2, 'Fuel', 200)] });
    expect(names(flow, { ...WIDE, width: 600 })).toEqual(['Rent', 'Fuel']);
    expect(barParts(flow, { ...WIDE, width: 600 })[1].labelled).toBe(false);
  });

  it('does not let one long name push the categories after it out', () => {
    const flow = flowOf({
      result: 'NO_INCOME', shown: { expense: 300000 },
      categories: [categoryOf(1, 'Rent', 140000), categoryOf(2, 'Everything for the new house and garden', 90000), categoryOf(3, 'Dining', 70000)],
    });
    expect(names(flow, { ...WIDE, width: 600 })).toHaveLength(3);
  });

  it('splits kept into Invested and Left over only when both have room', () => {
    expect(names()).toEqual(expect.arrayContaining(['Invested', 'Left over']));
    const thin = flowOf({ ...november, shown: { ...november.shown, invested: 600, leftOver: 65846 } });
    expect(names(thin)).toContain('Kept');
    expect(names(thin)).not.toContain('Invested');
    expect(barParts(thin, WIDE).find((p) => p.part.kind === 'kept')?.part.shown).toBe(66446);
  });
});

describe('describePart', () => {
  const part = (flow: typeof november, name: string) =>
    describePart(flow, barParts(flow, { ...WIDE, width: 2400 }).find((p) => p.part.name === name)!.part);

  it('says a share of the income in a settled month', () => {
    expect(part(november, 'Groceries')).toMatchObject({ share: '10% of what came in', after: 'after ₹380 back' });
    expect(part(november, 'Left over')).toMatchObject({ share: '32% of what came in', aside: 'Not your bank balance.' });
    expect(part(november, 'Invested').aside).toBe('Moved into investments this month.');
  });

  it('says a share of the spending when nothing was kept, or when money is not counted yet', () => {
    const over = flowOf({ ...november, result: 'OVERSPENT', shown: { income: 60000, expense: 78554, kept: -18554, leftOver: -18554 } });
    expect(part(over, 'Groceries').share).toBe('19% of what you spent');
    const atLeast = flowOf({ ...november, result: 'KEPT_AT_LEAST', shown: { ...november.shown, uncounted: 5000 } });
    expect(part(atLeast, 'Groceries').share).toBe('19% of what you spent');
    expect(part(atLeast, 'Left over').share).toBeNull();
  });

  it('never says 0%', () => {
    const flow = flowOf({ shown: { income: 145000, expense: 100, kept: 144900, leftOver: 144900 }, categories: [categoryOf(1, 'Parking', 100)] });
    expect(part(flow, 'Parking').share).toBe('less than 1% of what came in');
  });

  it('says 100% only for all of it', () => {
    const flow = flowOf({ shown: { income: 145000, expense: 100, kept: 144900, leftOver: 144900 }, categories: [categoryOf(1, 'Parking', 100)] });
    expect(part(flow, 'Kept').share).toBe('more than 99% of what came in');
    expect([percent(995, 1000), percent(994, 1000), percent(1000, 1000), percent(5, 1000), percent(4, 1000)])
      .toEqual(['more than 99%', '99%', '100%', '1%', 'less than 1%']);
  });
});
