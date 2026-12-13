import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { Leaving } from './Section';

const held = () => StyleSheet.flatten(screen.getByTestId('held-height', { includeHiddenElements: true }).props.style)?.minHeight;

it('keeps its height from the moment it starts to close, though what it holds has gone', () => {
  render(<Leaving leaving={false} testID="row"><Text>One</Text></Leaving>);
  fireEvent(screen.getByTestId('row'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 120 } } });
  expect(held()).toBeUndefined();
  screen.rerender(<Leaving leaving testID="row">{null}</Leaving>);
  expect(held()).toBe(120);
  screen.rerender(<Leaving leaving={false} testID="row"><Text>One</Text></Leaving>);
  expect(held()).toBeUndefined();
});
