import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CategoriesSection } from './CategoriesSection';
import { RemembersSection } from './RemembersSection';
import { AskFynSection } from './AskFynSection';
import { NeverSection } from './NeverSection';
import { MemoryRouter } from 'react-router-dom';
import { MoreSection } from './MoreSection';
import { askFyn, home, learning, trust } from '../landing-config';
import { CATEGORY_ROWS, MONTH_CARDS, MORE_BUDGETS, MORE_PEOPLE, RECURRING_CATEGORY } from './sampleMonth';

const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
const section = (container: HTMLElement) => container.querySelector('section') as HTMLElement;

describe('CategoriesSection', () => {
  it('shows the two rows of category names as two lists', () => {
    const { container } = render(<CategoriesSection />);
    const lists = all(container, '[data-drift]');
    expect(lists.map((l) => l.getAttribute('data-drift'))).toEqual(['0', '1']);
    expect(lists.map((l) => l.tagName)).toEqual(['UL', 'UL']);
    lists.forEach((list, row) => {
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([...CATEGORY_ROWS[row]]);
    });
  });

  // The film runs each row sideways without an end. The second set of names is what comes into
  // view as the first leaves; React draws it, and it is nothing to a screen reader.
  it('draws each row’s names a second time, hidden from screen readers and marked as the copy', () => {
    const { container } = render(<CategoriesSection />);
    all(container, '[data-drift]').forEach((list, row) => {
      const items = all(list, 'li');
      expect(items.map((li) => li.textContent)).toEqual([...CATEGORY_ROWS[row], ...CATEGORY_ROWS[row]]);
      const copies = all(list, 'li[data-copy]');
      expect(copies).toEqual(items.slice(CATEGORY_ROWS[row].length));
      copies.forEach((li) => expect(li).toHaveAttribute('aria-hidden', 'true'));
      items.slice(0, CATEGORY_ROWS[row].length).forEach((li) => expect(li).not.toHaveAttribute('aria-hidden'));
      // Every second name is drawn as an outline: the copy must carry the pattern on unbroken.
      expect(CATEGORY_ROWS[row].length % 2).toBe(0);
    });
  });

  it('has one h2, read by screen readers and not drawn', () => {
    render(<CategoriesSection />);
    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('Some of the categories');
    expect(headings[0]).toHaveClass('hf-sr');
  });
});

describe('RemembersSection', () => {
  it('has the heading and the reviewed sentence whole', () => {
    const { container } = render(<RemembersSection />);
    expect(section(container)).toHaveAttribute('id', 'features');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Correct it once. It remembers.');
    expect(screen.getByText(learning.blurb)).toBeInTheDocument();
  });

  it('shows six month cards in their final state', () => {
    const { container } = render(<RemembersSection />);
    const track = container.querySelector('[data-months]') as HTMLElement;
    const cards = all(track, '[data-month]');
    expect(cards.map((c) => c.getAttribute('data-month'))).toEqual(['0', '1', '2', '3', '4', '5']);
    cards.forEach((card, i) => {
      const month = MONTH_CARDS[i];
      expect(within(card).getByRole('heading', { level: 3 })).toHaveTextContent(month.month);
      expect(card).toHaveTextContent(`Tea stall\u2212₹${month.teaStall}`);
      expect(within(card).getByText(RECURRING_CATEGORY)).toBeInTheDocument();
      for (const [name] of month.others) expect(within(card).getByText(name)).toBeInTheDocument();
    });
    expect(cards[4]).toHaveTextContent('Gift shop\u2212₹1,150');
  });

  it('says the category was changed once and filled in five times', () => {
    render(<RemembersSection />);
    expect(screen.getAllByText('Changed by you, once')).toHaveLength(1);
    expect(screen.getAllByText('Filled in by Fynora')).toHaveLength(5);
    const first = document.querySelector('[data-month="0"]') as HTMLElement;
    expect(within(first).getByText('Changed by you, once')).toBeInTheDocument();
  });

  // The months are pinned only by the film, so only then is there a part to skip.
  it('offers Skip past the months only while the film is on, as the last control of the part', () => {
    const plain = render(<RemembersSection />);
    expect(screen.queryByRole('button', { name: 'Skip this part' })).toBeNull();
    plain.unmount();

    const { container } = render(<RemembersSection film />);
    const skip = screen.getByRole('button', { name: 'Skip this part' });
    const pin = container.querySelector('.hf-pin') as HTMLElement;
    expect(pin.lastElementChild).toBe(skip);
    expect(pin.querySelector('[data-months]')).not.toBeNull();
    expect(pin.querySelector('h2')).not.toBeNull();
  });

  // The block of other features comes straight after the months. Skip goes to it, not past it.
  it('sends Skip to the features block, the section after the months', async () => {
    const next = document.createElement('section');
    next.id = 'more-features';
    document.body.append(next);
    const scrolled = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    render(<RemembersSection film />);
    await userEvent.click(screen.getByRole('button', { name: 'Skip this part' }));
    expect(scrolled).toHaveBeenCalledTimes(1);
    scrolled.mockRestore();
    next.remove();
  });
});

describe('AskFynSection', () => {
  it('has the heading, the reviewed sentence and the small print', () => {
    const { container } = render(<AskFynSection />);
    expect(section(container)).toHaveAttribute('id', 'ask-fyn');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(askFyn.title);
    expect(screen.getByText(askFyn.blurb)).toBeInTheDocument();
    expect(section(container)).toHaveTextContent(`Sample answers. ${askFyn.points[1]}`);
  });

  it('has one button per example question, none pressed at first', () => {
    render(<AskFynSection />);
    const group = screen.getByRole('group', { name: 'Example questions' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual([...askFyn.examples]);
    expect(buttons.map((b) => b.getAttribute('data-question'))).toEqual(['0', '1', '2', '3']);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(Array(4).fill('false'));
  });

  it('shows a sample answer under each question', () => {
    const { container } = render(<AskFynSection />);
    const answers = all(container, '[data-answer]');
    expect(answers.map((a) => a.getAttribute('data-answer'))).toEqual(['0', '1', '2', '3']);
    ['₹93,793', '₹73,199', '₹4,100', '₹1,900 left'].forEach((amount, i) => {
      expect(answers[i]).toHaveTextContent(amount);
    });
    expect(answers[2]).toHaveTextContent('Two payments: Swiggy and a family dinner.');
    expect(answers[3]).toHaveTextContent('Dining is at ₹4,100 of ₹6,000 for August.');
  });

  // The film shows the same elements as a chat in a phone. What that needs besides them is drawn
  // here, by React, and is nothing to a screen reader: the phone's frame, and each question said
  // again above its answer.
  it('draws a phone frame and each question again in its answer, both hidden from screen readers', () => {
    const { container } = render(<AskFynSection />);
    const frame = container.querySelector('.hf-questions')!.firstElementChild!;
    expect(frame).toHaveClass('hf-phone');
    expect(frame).toHaveAttribute('aria-hidden', 'true');
    // Its name and its box to type in are words drawn on it, nothing a visitor can use.
    expect(frame).toHaveTextContent('Ask FynAsk about your money');
    expect(frame.querySelector('input, button, a, [tabindex]')).toBeNull();
    all(container, '[data-answer]').forEach((answer, i) => {
      const said = answer.querySelector('.hf-me')!;
      expect(said).toHaveAttribute('aria-hidden', 'true');
      expect(said).toHaveTextContent(askFyn.examples[i]);
      const reply = answer.querySelector('.hf-fyn')!;
      expect(reply).not.toHaveAttribute('aria-hidden');
      expect(reply.querySelector('b')).not.toBeNull();
      expect(answer.children).toHaveLength(2);
    });
  });

  it('marks the pressed question and repeats its answer for screen readers', async () => {
    const { container } = render(<AskFynSection />);
    const live = container.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live).toHaveClass('hf-sr');
    expect(live).toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole('button', { name: askFyn.examples[2] }));
    expect(screen.getByRole('button', { name: askFyn.examples[2] })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: askFyn.examples[0] })).toHaveAttribute('aria-pressed', 'false');
    expect(live).toHaveTextContent('₹4,100. Two payments: Swiggy and a family dinner.');
    await userEvent.click(screen.getByRole('button', { name: askFyn.examples[3] }));
    expect(screen.getByRole('button', { name: askFyn.examples[2] })).toHaveAttribute('aria-pressed', 'false');
    expect(live).toHaveTextContent('₹1,900 left. Dining is at ₹4,100 of ₹6,000 for August.');
  });

  it('un-presses a question when it is pressed again', async () => {
    const { container } = render(<AskFynSection />);
    const question = screen.getByRole('button', { name: askFyn.examples[1] });
    await userEvent.click(question);
    await userEvent.click(question);
    expect(question).toHaveAttribute('aria-pressed', 'false');
    expect(container.querySelector('[data-asked]')).toBeNull();
    expect(container.querySelector('[aria-live="polite"]')).toBeEmptyDOMElement();
  });

  it('does not name the company whose model answers', () => {
    const { container } = render(<AskFynSection />);
    expect(container.textContent).not.toMatch(/anthropic|claude/i);
  });
});

describe('NeverSection', () => {
  it('keeps both addresses: #trust, and #security as its first child', () => {
    const { container } = render(<NeverSection />);
    const trustSection = section(container);
    expect(trustSection).toHaveAttribute('id', 'trust');
    const first = trustSection.firstElementChild as HTMLElement;
    expect(first.tagName).toBe('SPAN');
    expect(first).toHaveAttribute('id', 'security');
    expect(first).toBeEmptyDOMElement();
  });

  it('lists the five things Fynora never does, word for word', () => {
    const { container } = render(<NeverSection />);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(trust.title);
    const lines = all(container, '[data-never]');
    expect(lines.map((l) => l.getAttribute('data-never'))).toEqual(['0', '1', '2', '3', '4']);
    expect(lines.map((l) => l.textContent)).toEqual([...trust.never]);
  });

  it('gives the reason in full, as one paragraph of ordinary text with each word in a box of its own', () => {
    const { container } = render(<NeverSection />);
    const reason = container.querySelector('.hf-why')!;
    const sentence = `${trust.whyLead} ${trust.whyBody}`;
    expect(reason.tagName).toBe('P');
    expect(reason.textContent).toBe(sentence);
    // The boxes are what the film lights one by one. Nothing is hidden from a screen reader, and
    // the spaces between words are real ones, so the paragraph reads and wraps as it always did.
    expect(all(reason, ':scope > span').map((word) => word.textContent)).toEqual(sentence.split(' '));
    expect(reason.querySelectorAll('[aria-hidden], [aria-label], [style]')).toHaveLength(0);
    expect(reason).not.toHaveAttribute('aria-label');
  });

  it('keeps three of the promises, each one word for word', () => {
    const { container } = render(<NeverSection />);
    const kept = all(container, '.hf-keep li').map((li) => li.textContent);
    expect(kept).toEqual([
      'Your original file stays yours to download',
      'Your transactions and statements are never shown to other users',
      'Export your data or delete your account from Settings, any time',
    ]);
    for (const line of kept) expect(trust.always).toContain(line);
  });
});

describe('MoreSection', () => {
  const show = () =>
    render(
      <MemoryRouter>
        <MoreSection />
      </MemoryRouter>,
    );

  it('is the part the Features link opens, with one heading and one sentence under it', () => {
    const { container } = show();
    expect(section(container)).toHaveAttribute('id', 'more-features');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('More than a sorted statement.');
    expect(screen.getByText(home.more.lead)).toBeInTheDocument();
  });

  it('lists seven things the product does, each with its name and one sentence', () => {
    const { container } = show();
    const tiles = all(container, '[data-tile]');
    expect(tiles.map((tile) => tile.getAttribute('data-tile'))).toEqual(['people', 'budgets', 'goals', 'reports', 'insights', 'events', 'converter']);
    expect(tiles.map((tile) => tile.tagName)).toEqual(Array(7).fill('LI'));
    expect(tiles.map((tile) => within(tile).getByRole('heading', { level: 3 }).textContent)).toEqual([
      'People', 'Budgets', 'Goals', 'Reports', 'Insights', 'Trips and events', 'Statement to Excel',
    ]);
    tiles.forEach((tile, i) => expect(within(tile).getByText(home.more.tiles[i].line)).toBeInTheDocument());
  });

  // Owner decision, 2026-09-21: investments are a small side feature and are not marketed on the
  // public page. And the year in review has no way in from the web app's menu, so it is not offered.
  it('names neither investments nor a year in review', () => {
    const { container } = show();
    expect(container.textContent).not.toMatch(/invest/i);
    expect(container.textContent).not.toMatch(/year in review|wrapped/i);
  });

  // The rows under People and the bars under Budgets are a drawing of the idea, not anyone's money.
  it('draws its sample rows for the eye only, and says they are a sample', () => {
    const { container } = show();
    const drawn = all(container, '[data-sample]');
    expect(drawn.map((d) => d.closest('[data-tile]')?.getAttribute('data-tile'))).toEqual(['people', 'budgets']);
    drawn.forEach((d) => expect(d).toHaveAttribute('aria-hidden', 'true'));
    expect(all(drawn[0], 'li').map((li) => li.textContent)).toEqual(MORE_PEOPLE.map(([name, state]) => `${name}${state}`));
    expect(all(drawn[1], 'li').map((li) => li.textContent)).toEqual(MORE_BUDGETS.map(([category, , , said]) => `${category}${said}`));
    // The note is about rows a screen reader does not hear, so it is for the eye too.
    expect(screen.getByText('Sample figures.')).toHaveAttribute('aria-hidden', 'true');
  });

  it('uses built-in category names in the budget sample, and never spends more than the limit', () => {
    const builtIn = CATEGORY_ROWS.flat();
    for (const [category, spent, limit] of MORE_BUDGETS) {
      expect(builtIn).toContain(category);
      expect(spent).toBeGreaterThan(0);
      expect(spent).toBeLessThan(limit);
    }
  });

  it('links the converter tile to the free converter page, and nothing else', () => {
    const { container } = show();
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/bank-statement-to-excel');
    expect(links[0]).toHaveAccessibleName('Open the statement converter');
    expect(links[0].closest('[data-tile]')).toHaveAttribute('data-tile', 'converter');
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });
});
