import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { FilmSection } from './FilmSection';
import { setFilmStep } from './filmStep';
import { hero, importSection } from '../landing-config';
import { BAR_PARTS, PART_OF_ROW, SAMPLE_ROWS } from './sampleMonth';

const q = (selector: string) => document.querySelector(selector) as HTMLElement;

describe('FilmSection, plain', () => {
  beforeEach(() => {
    render(
      <MemoryRouter>
        <FilmSection />
      </MemoryRouter>,
    );
  });

  it('tells the whole story as text, in order, with one h1', () => {
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(`${hero.headline} ${hero.headlineAccent}`);
    const order = [...document.querySelectorAll('[data-scene]')].map((e) => e.getAttribute('data-scene'));
    expect(order).toEqual(['hero', 'check', 'sort', 'see']);
    expect(
      screen.getByRole('heading', { level: 2, name: 'You kept ₹51,613 of the ₹1,24,812 that came in.' }),
    ).toBeInTheDocument();
    for (const s of ['Reading line by line', "One line doesn't add up. Held back.", 'Everything matches'])
      expect(screen.getByRole('heading', { level: 3, name: s })).toBeInTheDocument();
  });

  it('gives each step after the first an h2', () => {
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      importSection.titleLine2,
      'Then it sorts the payments.',
      'You kept ₹51,613 of the ₹1,24,812 that came in.',
    ]);
  });

  it('uses the reviewed sentences whole beside the three Check states', () => {
    const check = q('[data-scene="check"]');
    for (const proof of importSection.proofs.slice(0, 3)) expect(within(check).getByText(proof.body)).toBeInTheDocument();
    expect(within(check).queryByText(importSection.proofs[3].body)).toBeNull();
  });

  it('has one sign-up label, a link to the Check block and two assurances in the hero', () => {
    const heroBlock = q('[data-scene="hero"]');
    expect(within(heroBlock).getByRole('link', { name: 'Import a statement' })).toHaveAttribute('href', '/auth');
    expect(within(heroBlock).getByRole('link', { name: hero.secondaryCta })).toHaveAttribute('href', '#how');
    expect(within(heroBlock).getByText(hero.blurb)).toBeInTheDocument();
    expect(within(heroBlock).getByText('Never asks for your bank password')).toBeInTheDocument();
    expect(within(heroBlock).getByText('No transaction is added until you confirm')).toBeInTheDocument();
    expect(within(heroBlock).getAllByRole('listitem')).toHaveLength(2);
  });

  it('shows the statement once, labelled as a sample', () => {
    expect(document.querySelectorAll('[data-sheet]')).toHaveLength(1);
    const sheet = q('[data-sheet]');
    expect(within(sheet).getByText('Sample statement')).toBeInTheDocument();
    expect(within(sheet).getByText('1 to 31 August 2026')).toBeInTheDocument();
    expect(sheet).toHaveTextContent('Opening balance');
    expect(sheet).toHaveTextContent('42,180');
    expect(sheet).toHaveTextContent('12 transactions');
    expect(sheet).toHaveTextContent('Closing balance ₹93,793');
  });

  it('draws twelve rows whose balances run to the closing balance', () => {
    expect(document.querySelectorAll('[data-row]')).toHaveLength(12);
    expect(q('[data-row="0"] [data-cell="date"]')).toHaveTextContent('01 Aug');
    expect(q('[data-row="0"] [data-cell="name"]')).toHaveTextContent('Salary credit');
    expect(q('[data-row="0"] [data-cell="amount"]')).toHaveTextContent('+1,24,500');
    expect(q('[data-row="1"] [data-cell="amount"]')).toHaveTextContent('\u221228,000');
    expect(q('[data-row="5"] [data-cell="balance"]')).toHaveTextContent('1,15,090');
    expect(q('[data-row="11"] [data-cell="balance"]')).toHaveTextContent('93,793');
  });

  it('gives every row all six cells the film moves', () => {
    for (const row of document.querySelectorAll('[data-row]')) {
      const cells = [...row.querySelectorAll('[data-cell]')].map((c) => c.getAttribute('data-cell'));
      expect(cells).toEqual(['date', 'name', 'amount', 'balance', 'tick', 'tag']);
    }
    expect(q('[data-row="3"] [data-cell="tag"]')).toHaveTextContent('Dining');
    expect(q('[data-row="3"] [data-cell="tag"]')).toHaveAttribute('data-part', '4');
    expect(q('[data-row="0"]')).toHaveAttribute('data-credit');
    expect(q('[data-row="1"]')).not.toHaveAttribute('data-credit');
  });

  it('marks the held row, and keeps its warning away from screen readers until the film shows it', () => {
    const held = document.querySelectorAll('[data-held]');
    expect(held).toHaveLength(1);
    expect(held[0]).toHaveAttribute('data-row', '6');
    const warning = within(held[0] as HTMLElement).getByText('This line was not read');
    expect(warning).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows the final counter values, which the film counts up to', () => {
    expect(q('[data-counter="rows"]')).toHaveTextContent('12 of 12');
    expect(q('[data-counter="balance"]')).toHaveTextContent('₹93,793');
    expect(q('[data-counter="sorted"]')).toHaveTextContent('12 of 12');
    expect(q('[data-counter="categories"]')).toHaveTextContent('11');
    expect(q('[data-counter="kept"]')).toHaveTextContent('₹51,613');
    expect(q('[data-counter="kept"]').tagName).toBe('SPAN');
    for (const label of ['Rows checked', 'Balance so far', 'Payments sorted', 'Categories found'])
      expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('draws the bar as six pressable parts that add up to the money that came in', () => {
    const bar = q('[data-bar]');
    const parts = [...bar.querySelectorAll('button[data-part]')];
    expect(parts.map((b) => b.getAttribute('data-part'))).toEqual(['0', '1', '2', '3', '4', '5']);
    expect(parts.map((b) => b.getAttribute('aria-pressed'))).toEqual(Array(6).fill('false'));
    expect(screen.getByRole('button', { name: /^Rent\s*₹28,000$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Kept\s*₹51,613$/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Where the money went' })).toBe(bar);
  });

  it("lists a bar part's payments when it is pressed", async () => {
    expect(screen.getByText('Press a part of the bar to see its payments.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /The rest.*₹10,479/ }));
    const detail = q('[data-detail]');
    expect(detail).toHaveAttribute('aria-live', 'polite');
    expect(
      within(detail).getAllByText(/Swiggy|Amazon Pay|Electricity bill|Petrol pump|Netflix|Family dinner/),
    ).toHaveLength(6);
    expect(detail).toHaveTextContent('Netflix\u2212₹649');
    expect(screen.queryByText('Press a part of the bar to see its payments.')).toBeNull();
    expect(screen.getByRole('button', { name: /The rest/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Rent/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('lists the two credits and what was spent under Kept', async () => {
    await userEvent.click(screen.getByRole('button', { name: /^Kept/ }));
    const detail = q('[data-detail]');
    expect(detail).toHaveTextContent('Salary credit+₹1,24,500');
    expect(detail).toHaveTextContent('Interest credit+₹312');
    expect(detail).toHaveTextContent('Spent\u2212₹73,199');
    expect(detail.querySelectorAll('[data-credit]')).toHaveLength(2);
  });

  it('moves the pressed state when another part is pressed', async () => {
    await userEvent.click(screen.getByRole('button', { name: /^Rent/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Travel/ }));
    expect(screen.getByRole('button', { name: /^Rent/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /^Travel/ })).toHaveAttribute('aria-pressed', 'true');
    expect(q('[data-detail]')).toHaveTextContent('Flight tickets\u2212₹9,800');
    expect(q('[data-detail]')).not.toHaveTextContent('House rent');
  });

  it('selects a part when its stretch of the strip is clicked', async () => {
    const strip = [...q('[data-bar]').querySelectorAll('[data-strip-part]')];
    expect(strip).toHaveLength(6);
    await userEvent.click(strip[1]);
    expect(screen.getByRole('button', { name: /^Education/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('un-presses a part when it is pressed again, and brings the hint back', async () => {
    await userEvent.click(screen.getByRole('button', { name: /^Rent/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Rent/ }));
    expect(screen.getByRole('button', { name: /^Rent/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Press a part of the bar to see its payments.')).toBeInTheDocument();
    expect(q('[data-strip]')).not.toHaveAttribute('data-picked');
  });

  it('un-presses a part when its stretch of the strip is clicked again', async () => {
    const stretch = q('[data-strip-part="1"]');
    await userEvent.click(stretch);
    await userEvent.click(stretch);
    expect(screen.getByRole('button', { name: /^Education/ })).toHaveAttribute('aria-pressed', 'false');
    expect(stretch).not.toHaveAttribute('data-on');
  });

  // The film reads the height of the screen from this marker (the stylesheet makes it one small
  // viewport tall), never from the window, whose height changes as a phone's bars come and go.
  it('has one empty, unseen marker for the height of the screen, outside the stage', () => {
    const markers = document.querySelectorAll('[data-screen]');
    expect(markers).toHaveLength(1);
    const marker = markers[0];
    expect(marker).toHaveAttribute('aria-hidden', 'true');
    expect(marker).toBeEmptyDOMElement();
    expect(marker.parentElement).toBe(document.getElementById('film'));
    expect(marker.closest('[data-stage]')).toBeNull();
  });

  // A row's face is what the film colours and stretches into a part of the bar, while the row's
  // words stay the size they were. It is empty, unseen on the plain page, and no cell of the table.
  it('gives every row an empty face, first, for the film to colour and size', () => {
    const rows = [...document.querySelectorAll('[data-row]')];
    for (const row of rows) {
      const face = row.firstElementChild!;
      expect(face).toHaveAttribute('data-face');
      expect(face).toHaveAttribute('aria-hidden', 'true');
      expect(face).toBeEmptyDOMElement();
      expect(face).not.toHaveAttribute('role');
      expect(face).not.toHaveAttribute('data-cell');
    }
    expect(document.querySelectorAll('[data-face]')).toHaveLength(rows.length);
  });

  // Four rows stand a little off the paper on the first screen. The plain page draws them so
  // itself, because it is the film's first frame.
  it('marks the rows that stand off the paper, and only those', () => {
    const lifted = [...document.querySelectorAll('[data-row][data-lifted]')].map((row) => Number(row.getAttribute('data-row')));
    expect(lifted).toEqual(SAMPLE_ROWS.flatMap((row, i) => (row.lifted ? [i] : [])));
    expect(lifted).toHaveLength(4);
  });

  // In the film the rows fly into the bar and are the bar. The film says so with `data-bar-live`
  // on the stage; until then a row is a line of a statement and pressing it does nothing.
  it('picks a part when one of its rows is pressed, but only once the film has made the rows the bar', async () => {
    const row = q('[data-row="0"]');
    const part = BAR_PARTS[PART_OF_ROW[0]].name;
    await userEvent.click(row);
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();

    q('[data-stage]').setAttribute('data-bar-live', '');
    await userEvent.click(row.querySelector('[data-cell="name"]')!);
    expect(screen.getByRole('button', { pressed: true })).toHaveTextContent(part);
    await userEvent.click(row);
    expect(screen.queryByRole('button', { pressed: true })).toBeNull();
  });

  it('marks the rows outside the pressed part, for the film to dim', async () => {
    expect(document.querySelectorAll('[data-row][data-dim]')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: /^Rent/ }));
    const rent = BAR_PARTS.findIndex((p) => p.name === 'Rent');
    const dimmed = [...document.querySelectorAll('[data-row][data-dim]')].map((r) => Number(r.getAttribute('data-row')));
    expect(dimmed).toEqual(PART_OF_ROW.map((p, i) => (p === rent ? -1 : i)).filter((i) => i >= 0));
    expect(dimmed).toHaveLength(PART_OF_ROW.length - BAR_PARTS[rent].rows.length);
    await userEvent.click(screen.getByRole('button', { name: /^Rent/ }));
    expect(document.querySelectorAll('[data-row][data-dim]')).toHaveLength(0);
  });

  // The film keeps room under the bar for whichever list is pressed. It cannot draw a list to
  // measure it (it creates no element), so the longest one is on the page, never seen or heard.
  it('carries an unseen copy of the longest payment list, outside the announced list', () => {
    const probe = q('[data-detail-probe]');
    const lines = BAR_PARTS.map((p) => p.rows.length + (p.name === 'Kept' ? 1 : 0));
    expect(probe.querySelectorAll('li')).toHaveLength(Math.max(...lines));
    expect(probe).toHaveAttribute('aria-hidden', 'true');
    expect(probe.closest('[aria-live]')).toBeNull();
    expect(probe.querySelector('a, button, [tabindex]')).toBeNull();
    expect(probe).not.toHaveAttribute('data-detail');
    // The same list the pressed part shows, word for word.
    const longest = lines.indexOf(Math.max(...lines));
    const before = probe.textContent;
    q(`[data-part="${longest}"][aria-pressed]`).click();
    return screen.findByRole('button', { pressed: true }).then(() => {
      expect(q('[data-detail]').textContent).toBe(before);
    });
  });

  // A screen reader reads a row as cells under their column names, so the amount and the balance
  // after it are not two bare numbers. The four names are the four columns the plain page draws.
  // The fifth cell is the row's category: the stylesheet hides it (and so keeps it from screen
  // readers) until the film sorts the row, and the name it carries then needs no heading.
  it('reads the statement rows as a table with named columns', () => {
    const table = screen.getByRole('table', { name: 'Sample statement' });
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
      'Date', 'Details', 'Amount', 'Balance',
    ]);
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(13);
    expect(rows[0]).toHaveClass('hf-sr');
    expect(within(rows[1]).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      '01 Aug', 'Salary credit', '+1,24,500', '1,66,680', 'Salary',
    ]);
    for (const row of rows.slice(1)) {
      expect(within(row).getAllByRole('cell').map((c) => c.getAttribute('data-cell'))).toEqual([
        'date', 'name', 'amount', 'balance', 'tag',
      ]);
    }
    // The tick is a drawing and the warning belongs to the film: neither is a cell.
    expect(q('[data-row="6"] [data-cell="tick"]')).not.toHaveAttribute('role');
    expect(q('[data-row="6"] .hf-miss')).not.toHaveAttribute('role');
  });

  it('links "See how it works" to the Check block, and carries the hooks the film needs', () => {
    expect(document.getElementById('how')?.getAttribute('data-scene')).toBe('check');
    expect(document.getElementById('film')?.tagName).toBe('SECTION');
    expect(document.querySelectorAll('[data-stage]')).toHaveLength(1);
  });

  it('has no rail: nothing is pinned, so there is no step to jump to', () => {
    expect(screen.queryByRole('list', { name: 'Jump to a step' })).toBeNull();
    expect(document.querySelectorAll('[data-rail]')).toHaveLength(0);
    expect(q('[data-foot]')).toBeEmptyDOMElement();
  });

  it('lets a script put keyboard focus on the headline and on the Check heading, without putting them in the tab order', () => {
    expect(q('h1')).toHaveAttribute('tabindex', '-1');
    expect(q('#how h2')).toHaveAttribute('tabindex', '-1');
    expect(document.querySelectorAll('#film [tabindex]')).toHaveLength(2);
  });
});

describe('FilmSection, with the film on', () => {
  const rail = () => screen.getByRole('list', { name: 'Jump to a step' });
  const steps = () => within(rail()).getAllByRole('button');

  beforeEach(() => {
    render(
      <MemoryRouter>
        <FilmSection film />
      </MemoryRouter>,
    );
  });
  afterEach(() => act(() => setFilmStep(0)));

  it('has a rail of four buttons named Upload, Check, Sort, See, in a list named "Jump to a step"', () => {
    expect(rail().tagName).toBe('OL');
    expect(within(rail()).getAllByRole('listitem')).toHaveLength(4);
    expect(steps().map((step) => step.textContent)).toEqual(['Upload', 'Check', 'Sort', 'See']);
    expect(steps().map((step) => step.getAttribute('data-rail'))).toEqual(['0', '1', '2', '3']);
    for (const step of steps()) expect(step).toHaveAttribute('type', 'button');
  });

  it('keeps the rail in the foot row, before Skip, which stays the last control of the film', () => {
    expect(rail().parentElement).toBe(q('[data-foot]'));
    const controls = [...document.querySelectorAll('#film :is(a[href], button)')];
    expect(controls.slice(-5, -1)).toEqual(steps());
    expect(controls[controls.length - 1]).toHaveAccessibleName('Skip this part');
  });

  it('marks the step the film is at as the current one, and follows it', () => {
    const current = () => steps().map((step) => step.getAttribute('aria-current'));
    expect(current()).toEqual(['step', null, null, null]);
    act(() => setFilmStep(2));
    expect(current()).toEqual([null, null, 'step', null]);
    act(() => setFilmStep(3));
    expect(current()).toEqual([null, null, null, 'step']);
  });

  it('draws each step’s run as a mark a screen reader does not meet', () => {
    for (const step of steps()) {
      const run = step.querySelector('i');
      expect(run).toHaveAttribute('aria-hidden', 'true');
      expect(run).toBeEmptyDOMElement();
    }
  });
});
