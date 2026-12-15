import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../api/endpoints', () => ({
  exitSurveyApi: { current: vi.fn(), shown: vi.fn(), dismiss: vi.fn(), answer: vi.fn() },
}));

import { exitSurveyApi } from '../api/endpoints';
import { EXIT_SURVEY_REASONS } from '../lib/exitSurvey';
import { SubscriptionExitCard } from './SubscriptionExitCard';

const api = vi.mocked(exitSurveyApi);
const QUESTION = "What was the main reason you didn't continue?";
const CARD = { id: 's1', planCode: 'PLUS', showing: 1 };

function renderCard(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return { client, ...render(<QueryClientProvider client={client}><SubscriptionExitCard /></QueryClientProvider>) };
}

describe('SubscriptionExitCard', () => {
  beforeEach(() => {
    api.current.mockReset().mockResolvedValue(CARD);
    api.shown.mockReset().mockResolvedValue(undefined);
    api.dismiss.mockReset().mockResolvedValue(undefined);
    api.answer.mockReset().mockResolvedValue(undefined);
  });

  it.each([['there is nothing to ask', () => api.current.mockResolvedValue(null)],
    ['the question cannot be fetched', () => api.current.mockRejectedValue(new Error('down'))]])(
    'renders nothing, and reports nothing, when %s', async (_name, arrange) => {
      arrange();
      const { container } = renderCard();
      await waitFor(() => expect(api.current).toHaveBeenCalled());
      await waitFor(() => expect(container).toBeEmptyDOMElement());
      expect(api.shown).not.toHaveBeenCalled();
    });

  it('shows the question with all eight reasons and tells the server once', async () => {
    const { client } = renderCard();

    expect(await screen.findByRole('group', { name: QUESTION })).toBeInTheDocument();
    expect(screen.getByText("Your paid Plus plan has ended. We'd love to understand why.")).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(EXIT_SURVEY_REASONS.map((r) => r.label));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await client.refetchQueries();
    expect(api.shown).toHaveBeenCalledTimes(1);
    expect(api.shown).toHaveBeenCalledWith('s1', 1);
  });

  it('does not name a plan it does not know', async () => {
    api.current.mockResolvedValue({ ...CARD, planCode: null });
    renderCard();
    expect(await screen.findByText("Your paid plan has ended. We'd love to understand why.")).toBeInTheDocument();
  });

  it('needs a reason, then sends it with the comment and says thank you', async () => {
    renderCard();
    expect(await screen.findByRole('button', { name: 'Send feedback' })).toBeDisabled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('A feature I needed was missing'));
    await userEvent.type(screen.getByLabelText(/Anything else/), '  Family view ');
    expect(screen.getByText('14/1000')).toBeInTheDocument();
    expect(screen.getByText("Please don't include account numbers, card details or passwords.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }));

    expect(api.answer).toHaveBeenCalledWith('s1', 'MISSING_FEATURE', 'Family view');
    expect(await screen.findByRole('status')).toHaveTextContent('Thank you.');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(api.dismiss).not.toHaveBeenCalled();
  });

  it('sends no comment when none was written', async () => {
    renderCard();
    await userEvent.click(await screen.findByLabelText('Other'));
    await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(api.answer).toHaveBeenCalledWith('s1', 'OTHER', null);
  });

  it('keeps what was typed when sending fails, and can send again', async () => {
    api.answer.mockRejectedValueOnce(new Error('down'));
    renderCard();
    await userEvent.click(await screen.findByLabelText('Other'));
    await userEvent.type(screen.getByRole('textbox'), 'Still here');
    await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't send your feedback. Please try again.");
    expect(screen.getByRole('textbox')).toHaveValue('Still here');
    await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(await screen.findByRole('status')).toBeInTheDocument();
  });

  it.each(['Not now', 'Close'])('"%s" puts it off, even if the server cannot be told', async (name) => {
    api.dismiss.mockRejectedValue(new Error('down'));
    const { container } = renderCard();
    await userEvent.click(await screen.findByRole('button', { name }));
    expect(api.dismiss).toHaveBeenCalledWith('s1', 1);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the second asking on a page left open, and reports it as the second', async () => {
    const { client } = renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    api.current.mockResolvedValue({ ...CARD, showing: 2 });
    await client.refetchQueries();

    expect(await screen.findByRole('group', { name: QUESTION })).toBeInTheDocument();
    expect(api.shown).toHaveBeenLastCalledWith('s1', 2);
  });

  it('never takes the card away from someone who is answering', async () => {
    const { client } = renderCard();
    await userEvent.click(await screen.findByLabelText('Other'));
    await userEvent.type(screen.getByRole('textbox'), 'Half a thou');
    api.current.mockResolvedValue(null);
    await client.refetchQueries();
    expect(screen.getByRole('textbox')).toHaveValue('Half a thou');
  });

  it('goes away by itself when the customer has paid again, even with a reason picked', async () => {
    const { client, container } = renderCard();
    await userEvent.click(await screen.findByLabelText('Other'));
    api.current.mockResolvedValue(null);
    await client.invalidateQueries({ queryKey: ['entitlements'] });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  // staleTime as in AccountQueryProvider: coming back this soon does not ask the server again.
  describe('leaving the dashboard and coming straight back', () => {
    const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });

    it('still shows a question not yet dealt with', async () => {
      const first = renderCard(client());
      await screen.findByRole('group', { name: QUESTION });
      first.unmount();
      renderCard(first.client);
      expect(screen.getByRole('group', { name: QUESTION })).toBeInTheDocument();
      expect(api.current).toHaveBeenCalledTimes(1);
    });

    it.each(['Not now', 'Send feedback'])('does not bring it back after "%s"', async (name) => {
      const first = renderCard(client());
      await userEvent.click(await screen.findByLabelText('Other'));
      await userEvent.click(screen.getByRole('button', { name }));
      if (name === 'Send feedback') await screen.findByRole('status');
      first.unmount();
      const { container } = renderCard(first.client);
      expect(container).toBeEmptyDOMElement();
    });

    it('does not show an old cached card before the server has been asked again', async () => {
      const c = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      c.setQueryData(['entitlements', 'subscription-exit-survey'], CARD, { updatedAt: 1 });
      api.current.mockReturnValue(new Promise(() => {}));
      const { container } = renderCard(c);
      await waitFor(() => expect(api.current).toHaveBeenCalled());
      expect(container).toBeEmptyDOMElement();
    });
  });

  it('asks about a later ending, even if the card was closed while the last answer was being sent', async () => {
    let arrived = () => {};
    api.answer.mockReturnValue(new Promise<void>((resolve) => { arrived = () => resolve(); }) as never);
    const { client } = renderCard();
    await userEvent.click(await screen.findByLabelText('Other'));
    await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    arrived();
    api.current.mockResolvedValue({ ...CARD, id: 's2' });
    await client.refetchQueries();

    expect(await screen.findByRole('group', { name: QUESTION })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('brings the thank-you into view: on a small screen it lands above where "Send feedback" was', async () => {
    // jsdom has no layout and no scrollIntoView of its own.
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      renderCard();
      await userEvent.click(await screen.findByLabelText('Other'));
      expect(scrolled).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
      const thanks = await screen.findByRole('status');
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(scrolled.mock.contexts[0]).toBe(thanks);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
});
