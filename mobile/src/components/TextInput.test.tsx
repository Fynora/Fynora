import { createRef } from 'react';
import { Platform, StyleSheet, type TextInputInstance } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { typography } from '../theme';
import { TextField } from './TextField';
import { TextInput } from './TextInput';

const lineOf = (el: { props: { style?: unknown } }) =>
  (StyleSheet.flatten(el.props.style as never) as { lineHeight?: number } | undefined)?.lineHeight;

describe('TextInput', () => {
  const os = Platform.OS;
  afterEach(() => { Platform.OS = os; });

  it.each([
    ['no style', undefined],
    ['a style with no line height', { fontSize: 14 }],
    ['a step of the type ramp, which names one', typography.bodyM],
  ])('on iOS clears the line height a reused field may keep: %s', async (_name, style) => {
    Platform.OS = 'ios';
    await render(<TextInput accessibilityLabel="Box" style={style} />);
    expect(lineOf(screen.getByLabelText('Box'))).toBe(0);
  });

  it('on Android leaves the style as it was written', async () => {
    Platform.OS = 'android';
    await render(<TextInput accessibilityLabel="Box" style={{ fontSize: 14 }} />);
    expect(screen.getByLabelText('Box').props.style).toEqual({ fontSize: 14 });
  });

  it('keeps the rest of the style, the ref and typing', async () => {
    Platform.OS = 'ios';
    const ref = createRef<TextInputInstance>();
    const onChangeText = jest.fn();
    await render(<TextInput ref={ref} accessibilityLabel="Box" style={{ fontSize: 14 }} onChangeText={onChangeText} />);
    const box = screen.getByLabelText('Box');
    expect(box).toHaveStyle({ fontSize: 14 });
    expect(ref.current).not.toBeNull();
    await fireEvent.changeText(box, 'rent');
    expect(onChangeText).toHaveBeenCalledWith('rent');
  });

  it('is what the shared labelled field draws', async () => {
    Platform.OS = 'ios';
    await render(<TextField label="Name" value="" onChangeText={() => {}} />);
    expect(lineOf(screen.getByLabelText('Name'))).toBe(0);
  });
});
