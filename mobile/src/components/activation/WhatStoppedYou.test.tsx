import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import { activationApi } from '../../api/endpoints';
import { WhatStoppedYou } from './WhatStoppedYou';
import { resetActivationAnsweredForTests } from '../../lib/activationQuestions';

// Hoisted above the imports by babel-jest.
jest.mock('../../api/endpoints', () => ({
  activationApi: { answer: jest.fn(), question: jest.fn() },
}));

const answer = activationApi.answer as jest.Mock;
const question = activationApi.question as jest.Mock;

function buttonLabels(): string[] {
  return screen.getAllByRole('button').map((b) => {
    const label = b.props.accessibilityLabel;
    return typeof label === 'string' ? label : '';
  });
}

/** Lets the server check (and anything else already resolved) settle. */
async function settle() {
  await waitFor(() => expect(question).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
}

describe('WhatStoppedYou', () => {
  beforeEach(() => {
    answer.mockReset().mockResolvedValue(undefined);
    // The server allows whichever moment is asked about, unless a test says otherwise.
    question.mockReset().mockImplementation(async (m?: string) => m ?? null);
    resetActivationAnsweredForTests();
  });

  it('rendersEachMomentsExactCopy', async () => {
    const { unmount } = render(<WhatStoppedYou moment="NO_FILE" />);
    expect(await screen.findByText('What got in the way when you tried to add a statement earlier?')).toBeOnTheScreen();
    expect(buttonLabels()).toEqual([
      "I don't have a statement to add", "I'm not comfortable uploading it", "I wasn't sure how to do it",
      "I didn't see how it would help", "I don't want to do it now", 'Skip',
    ]);
    unmount();

    const refused = render(<WhatStoppedYou moment="REFUSED" />);
    expect(await screen.findByText('What would you like to do now?')).toBeOnTheScreen();
    expect(buttonLabels()).toEqual([
      "I'll try another file", "I don't have another statement", "I don't understand what went wrong", "I'll leave it for now", 'Skip',
    ]);
    refused.unmount();

    render(<WhatStoppedYou moment="NOT_CONFIRMED" />);
    expect(await screen.findByText('What made it difficult to save your statement?')).toBeOnTheScreen();
    expect(buttonLabels()).toEqual([
      "The transactions didn't look right", 'I chose the wrong file', "I'm not ready to save it yet", "I'll come back to it later", 'Skip',
    ]);
  });

  it('postsTheTappedAnswer', async () => {
    const onDone = jest.fn();
    render(<WhatStoppedYou moment="REFUSED" onDone={onDone} />);

    fireEvent.press(await screen.findByText("I don't understand what went wrong"));

    expect(answer).toHaveBeenCalledWith('REFUSED', 'DONT_UNDERSTAND_FAILURE');
    expect(await screen.findByText('Thanks.')).toBeOnTheScreen();
    expect(screen.queryByText('What would you like to do now?')).not.toBeOnTheScreen();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('skipPostsSkipped', async () => {
    render(<WhatStoppedYou moment="NOT_CONFIRMED" />);

    fireEvent.press(await screen.findByText('Skip'));

    expect(answer).toHaveBeenCalledWith('NOT_CONFIRMED', 'SKIPPED');
  });

  it('conflictHidesWithoutError', async () => {
    answer.mockRejectedValue({ response: { status: 409 } });
    const onDone = jest.fn();
    render(<WhatStoppedYou moment="NO_FILE" onDone={onDone} />);

    fireEvent.press(await screen.findByText("I don't want to do it now"));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('What got in the way when you tried to add a statement earlier?')).not.toBeOnTheScreen();
    expect(screen.queryByText('Thanks.')).not.toBeOnTheScreen();
  });

  it('sends one answer even when tapped twice quickly', async () => {
    answer.mockImplementation(() => new Promise(() => {}));
    render(<WhatStoppedYou moment="NO_FILE" />);

    fireEvent.press(await screen.findByText("I don't want to do it now"));
    fireEvent.press(screen.getByText("I wasn't sure how to do it"));

    expect(answer).toHaveBeenCalledTimes(1);
  });

  it('shows no further question today once one was answered', async () => {
    const first = render(<WhatStoppedYou moment="REFUSED" />);
    fireEvent.press(await screen.findByText("I'll try another file"));
    expect(await screen.findByText('Thanks.')).toBeOnTheScreen();
    first.unmount();

    question.mockClear();
    render(<WhatStoppedYou moment="NOT_CONFIRMED" />);
    expect(screen.queryByText('What made it difficult to save your statement?')).not.toBeOnTheScreen();
    expect(question).not.toHaveBeenCalled();
  });

  it('a 409 also means today is answered, but a network failure does not', async () => {
    answer.mockRejectedValueOnce({ response: { status: 409 } });
    const first = render(<WhatStoppedYou moment="REFUSED" />);
    fireEvent.press(await screen.findByText('Skip'));
    await waitFor(() => expect(screen.queryByText('What would you like to do now?')).not.toBeOnTheScreen());
    first.unmount();
    const second = render(<WhatStoppedYou moment="REFUSED" />);
    expect(screen.queryByText('What would you like to do now?')).not.toBeOnTheScreen();
    second.unmount();

    resetActivationAnsweredForTests();
    answer.mockRejectedValueOnce(new Error('Network Error'));
    const third = render(<WhatStoppedYou moment="NO_FILE" />);
    fireEvent.press(await screen.findByText("I don't want to do it now"));
    await waitFor(() => expect(screen.queryByText("I don't want to do it now")).not.toBeOnTheScreen());
    third.unmount();

    render(<WhatStoppedYou moment="NO_FILE" />);
    expect(await screen.findByText('What got in the way when you tried to add a statement earlier?')).toBeOnTheScreen();
  });

  // Spec §4.3: a moment answered or skipped is not asked again for 30 days. Only the server knows
  // that (and today's answer after a restart), so a question it would refuse is never offered.
  it('asks the server first and stays hidden when the moment may not be asked now', async () => {
    question.mockResolvedValue(null);
    render(<WhatStoppedYou moment="REFUSED" />);

    await settle();
    expect(question).toHaveBeenCalledWith('REFUSED');
    expect(screen.queryByText('What would you like to do now?')).not.toBeOnTheScreen();
    expect(answer).not.toHaveBeenCalled();
  });

  it('stays hidden when the server cannot be asked', async () => {
    question.mockRejectedValue(new Error('Network Error'));
    render(<WhatStoppedYou moment="NOT_CONFIRMED" />);

    await settle();
    expect(screen.queryByText('What made it difficult to save your statement?')).not.toBeOnTheScreen();
  });

  it('shows nothing while the server is being asked, framed or not', () => {
    question.mockReturnValue(new Promise(() => {}));
    render(<WhatStoppedYou moment="REFUSED" framed />);

    expect(screen.queryByText('What would you like to do now?')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('what-stopped-you-frame')).not.toBeOnTheScreen();
  });

  it('a question the server chose shows at once, without asking again', () => {
    render(<WhatStoppedYou moment="NO_FILE" chosenByServer />);

    expect(screen.getByText('What got in the way when you tried to add a statement earlier?')).toBeOnTheScreen();
    expect(question).not.toHaveBeenCalled();
  });

  it('noTextInput', async () => {
    render(<WhatStoppedYou moment="NO_FILE" />);
    await screen.findByText('What got in the way when you tried to add a statement earlier?');
    expect(screen.UNSAFE_queryAllByType(TextInput)).toHaveLength(0);
  });
});
