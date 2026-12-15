import type { ComponentProps } from 'react';
import { Keyboard } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { exitSurveyApi } from '../api/endpoints';
import { EXIT_SURVEY_REASONS } from '../lib/exitSurvey';
import { SubscriptionExitCard } from './SubscriptionExitCard';

// Hoisted above the imports by babel-jest.
jest.mock('../api/endpoints', () => ({
  exitSurveyApi: { current: jest.fn(), shown: jest.fn(), dismiss: jest.fn(), answer: jest.fn() },
}));
// Pinned to "unknown", as on a first render: GlassSurface switches between its solid and glass
// renders once the real setting resolves, re-mounting the card's children mid-test.
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));

const api = exitSurveyApi as jest.Mocked<typeof exitSurveyApi>;
const CARD = { id: 's1', planCode: 'PLUS', showing: 1 };
const QUESTION = "What was the main reason you didn't continue?";
const COMMENT = "Anything else you'd like us to know? Optional";

// staleTime as in api/queryClient.ts.
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 30_000 } } });

function renderCard(client = newClient(), props: ComponentProps<typeof SubscriptionExitCard> = {}) {
  render(<QueryClientProvider client={client}><SubscriptionExitCard {...props} /></QueryClientProvider>);
  return client;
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
      renderCard();
      await waitFor(() => expect(api.current).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByTestId('subscription-exit-card')).not.toBeOnTheScreen();
      expect(api.shown).not.toHaveBeenCalled();
    });

  it('shows the question with all eight reasons and tells the server once', async () => {
    const client = renderCard();
    expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
    expect(screen.getByText("Your paid Plus plan has ended. We'd love to understand why.")).toBeOnTheScreen();
    expect(screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel)).toEqual(EXIT_SURVEY_REASONS.map((r) => r.label));

    await act(() => client.refetchQueries());
    expect(api.shown).toHaveBeenCalledTimes(1);
    expect(api.shown).toHaveBeenCalledWith('s1', 1);
  });

  it('needs a reason, then sends it with the comment and says thank you', async () => {
    renderCard();
    expect(await screen.findByRole('button', { name: 'Send feedback' })).toBeDisabled();
    expect(screen.queryByLabelText(COMMENT)).not.toBeOnTheScreen();

    fireEvent.press(screen.getByRole('radio', { name: 'A feature I needed was missing' }));
    fireEvent.changeText(screen.getByLabelText(COMMENT), '  Family view ');
    expect(screen.getByText('14/1000')).toBeOnTheScreen();
    expect(screen.getByText("Please don't include account numbers, card details or passwords.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Send feedback' }));

    expect(await screen.findByText('Thank you. Your feedback helps us make Fynora better.')).toBeOnTheScreen();
    expect(api.answer).toHaveBeenCalledWith('s1', 'MISSING_FEATURE', 'Family view');
    fireEvent.press(screen.getByLabelText('Close'));
    await act(async () => {});
    expect(screen.queryByTestId('subscription-exit-card')).not.toBeOnTheScreen();
    expect(api.dismiss).not.toHaveBeenCalled();
  });

  it('keeps what was typed when sending fails, and can send again', async () => {
    api.answer.mockRejectedValueOnce(new Error('down'));
    renderCard();
    fireEvent.press(await screen.findByRole('radio', { name: 'Other' }));
    fireEvent.changeText(screen.getByLabelText(COMMENT), 'Still here');
    fireEvent.press(screen.getByRole('button', { name: 'Send feedback' }));

    expect(await screen.findByText("We couldn't send your feedback. Please try again.")).toBeOnTheScreen();
    expect(screen.getByLabelText(COMMENT)).toHaveDisplayValue('Still here');
    fireEvent.press(screen.getByRole('button', { name: 'Send feedback' }));
    expect(await screen.findByText(/Thank you/)).toBeOnTheScreen();
  });

  it.each(['Not now', 'Close'])('"%s" puts it off, even if the server cannot be told', async (name) => {
    api.dismiss.mockRejectedValue(new Error('down'));
    renderCard();
    fireEvent.press(await screen.findByRole('button', { name }));
    await act(async () => {});
    expect(api.dismiss).toHaveBeenCalledWith('s1', 1);
    expect(screen.queryByTestId('subscription-exit-card')).not.toBeOnTheScreen();
  });

  // The home tab stays mounted for as long as the app is open.
  it('shows the second asking without a restart, and reports it as the second', async () => {
    const client = renderCard();
    fireEvent.press(await screen.findByRole('button', { name: 'Not now' }));
    api.current.mockResolvedValue({ ...CARD, showing: 2 });
    await act(() => client.refetchQueries());

    expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
    expect(api.shown).toHaveBeenLastCalledWith('s1', 2);
  });

  it('never takes the card away from someone who is answering', async () => {
    const client = renderCard();
    fireEvent.press(await screen.findByRole('radio', { name: 'Other' }));
    fireEvent.changeText(screen.getByLabelText(COMMENT), 'Half a thou');
    api.current.mockResolvedValue(null);
    await act(() => client.refetchQueries());
    expect(screen.getByLabelText(COMMENT)).toHaveDisplayValue('Half a thou');
  });

  it('goes away once they have paid again, even with a reason picked', async () => {
    const client = renderCard();
    fireEvent.press(await screen.findByRole('radio', { name: 'Other' }));
    api.current.mockResolvedValue(null);
    await act(() => client.invalidateQueries({ queryKey: ['entitlements'] }));
    await waitFor(() => expect(screen.queryByTestId('subscription-exit-card')).not.toBeOnTheScreen());
  });

  it.each(['Not now', 'Send feedback'])('does not come back from the cache after "%s"', async (name) => {
    const client = renderCard();
    fireEvent.press(await screen.findByRole('radio', { name: 'Other' }));
    fireEvent.press(screen.getByRole('button', { name }));
    if (name === 'Send feedback') await screen.findByText(/Thank you/);
    screen.unmount();
    renderCard(client);
    await act(async () => {});
    expect(screen.queryByTestId('subscription-exit-card')).not.toBeOnTheScreen();
  });

  it('asks about a later ending, even if the card was closed while the last answer was being sent', async () => {
    let arrived = () => {};
    api.answer.mockReturnValue(new Promise<void>((resolve) => { arrived = () => resolve(); }) as never);
    const client = renderCard();
    fireEvent.press(await screen.findByRole('radio', { name: 'Other' }));
    fireEvent.press(screen.getByRole('button', { name: 'Send feedback' }));
    fireEvent.press(screen.getByLabelText('Close'));
    await act(async () => arrived());
    api.current.mockResolvedValue({ ...CARD, id: 's2' });
    await act(() => client.refetchQueries());

    expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
    expect(screen.queryByText(/Thank you/)).not.toBeOnTheScreen();
  });

  it('asks the screen to keep the form above the keyboard, when it opens and as the comment grows', async () => {
    const onWriting = jest.fn();
    const keyboard = jest.spyOn(Keyboard, 'addListener');
    renderCard(newClient(), { onWriting });
    fireEvent.press(await screen.findByRole('radio', { name: 'Other' }));
    const comment = screen.getByLabelText(COMMENT);
    const opened = () => act(() => keyboard.mock.calls.findLast(([name]) => name === 'keyboardDidShow')![1]({} as never));

    // Another screen's keyboard, and the box being laid out: nobody is writing here.
    opened();
    fireEvent(comment, 'contentSizeChange', { nativeEvent: { contentSize: { width: 1, height: 1 } } });
    expect(onWriting).not.toHaveBeenCalled();

    fireEvent(comment, 'focus');
    opened();
    expect(onWriting).toHaveBeenCalledTimes(1);
    fireEvent(comment, 'contentSizeChange', { nativeEvent: { contentSize: { width: 1, height: 40 } } });
    expect(onWriting).toHaveBeenCalledTimes(2);

    fireEvent(comment, 'blur');
    opened();
    expect(onWriting).toHaveBeenCalledTimes(2);
    keyboard.mockRestore();
  });

  it('tells the screen once the answer is in, so the thank-you can be brought into view', async () => {
    const onSent = jest.fn();
    api.answer.mockRejectedValueOnce(new Error('down'));
    renderCard(newClient(), { onSent });
    fireEvent.press(await screen.findByRole('radio', { name: 'Other' }));
    fireEvent.press(screen.getByRole('button', { name: 'Send feedback' }));
    expect(await screen.findByText("We couldn't send your feedback. Please try again.")).toBeOnTheScreen();
    expect(onSent).not.toHaveBeenCalled();

    fireEvent.press(screen.getByRole('button', { name: 'Send feedback' }));
    expect(await screen.findByText(/^Thank you\./)).toBeOnTheScreen();
    expect(onSent).toHaveBeenCalledTimes(1);
  });
});
