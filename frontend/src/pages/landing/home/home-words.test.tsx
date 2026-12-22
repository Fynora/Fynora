import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { billingApi } from '../../../api/endpoints';
import HomeFilm from '../../HomeFilm';
import * as config from '../landing-config';
import { resetBillingOffersCache } from '../offers';
import * as plans from '../plans';
import { COLUMNS } from '../SiteFooter';
import { homeCopy } from './homeCopy';
import * as sample from './sampleMonth';

/**
 * The page may say only what is in the reviewed copy (landing-config.ts, homeCopy.ts), the price
 * file (plans.ts) and the sample month (sampleMonth.ts). A sentence typed straight into a
 * component would skip the claims checklist; this test fails on it.
 *
 * How it works: take the page's text, cut out every allowed string, longest first, and nothing
 * with a letter in it may be left. Figures and signs are not checked here: every figure on the
 * page is built from the sample month or the price file, and their own tests check those.
 */

/** Every string held anywhere in a value. Functions are not called here. */
function stringsIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') found.push(value);
  else if (Array.isArray(value)) value.forEach((item) => stringsIn(item, found));
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => stringsIn(item, found));
  return found;
}

function allowedStrings(): string[] {
  const upTo = (n: number) => Array.from({ length: n + 1 }, (_, i) => String(i));
  const rows = sample.SAMPLE_ROWS.length;
  return [
    ...stringsIn(config),
    ...stringsIn(homeCopy),
    ...stringsIn(plans),
    ...stringsIn(sample),
    ...stringsIn(COLUMNS),
    // The forms the page builds from those files, with the page's own values.
    homeCopy.see.kept(sample.rupees(sample.TOTALS.kept), sample.rupees(sample.TOTALS.moneyIn)),
    sample.STATEMENT_LABELS.count(rows),
    ...sample.SAMPLE_ROWS.map((row) => sample.rowDate(row.day)),
    ...upTo(rows).map((n) => homeCopy.counters.outOf(n, String(rows))),
    ...upTo(rows).map((n) => homeCopy.counters.outOf(n, String(sample.DISTINCT_CATEGORIES))),
    ...plans.PRICING_CARDS.flatMap((plan) => [
      ...stringsIn(plans.priceForCycle(plan, 'monthly')),
      ...stringsIn(plans.priceForCycle(plan, 'yearly')),
      homeCopy.billing.save(plans.yearlySavingsPct(plan) ?? 0),
    ]),
    // Said outside those files. Each of these is named in the pull request.
    'Fynora', // the logo
    'Fynora Technovation LLP. All rights reserved.', // the footer's copyright line, as SiteFooter.tsx has it
    'Logos provided by Logo.dev', // components/LogoCredit.tsx, the credit the logo service requires
  ];
}

beforeEach(() => {
  resetBillingOffersCache();
  vi.spyOn(billingApi, 'offers').mockResolvedValue([]);
});
afterEach(() => {
  vi.restoreAllMocks();
  resetBillingOffersCache();
});

it('shows no sentence that is not in the copy, price or sample-data files', () => {
  render(
    <MemoryRouter>
      <HomeFilm />
    </MemoryRouter>,
  );
  const squeeze = (s: string) => s.replace(/\s+/g, ' ');
  let text = squeeze(document.querySelector('[data-home-film]')!.textContent!);
  const allowed = [...new Set(allowedStrings().map(squeeze))].filter((s) => s.trim() !== '');
  for (const s of allowed.sort((a, b) => b.length - a.length)) text = text.split(s).join(' ');
  expect(text.replace(/[^A-Za-z]+/g, ' ').trim()).toBe('');
});

it('would catch a sentence typed into a component', () => {
  const squeeze = (s: string) => s.replace(/\s+/g, ' ');
  let text = squeeze(`${homeCopy.cta} Trusted by everyone. ${homeCopy.sortHeading}`);
  for (const s of [...new Set(allowedStrings().map(squeeze))].filter((x) => x.trim() !== '').sort((a, b) => b.length - a.length)) {
    text = text.split(s).join(' ');
  }
  expect(text.replace(/[^A-Za-z]+/g, ' ').trim()).not.toBe('');
});
