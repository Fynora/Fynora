import { StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';

/** The nearest drawn view above `element` that lays its children out in a row. */
export function rowOf(element: ReactTestInstance): ReactTestInstance {
  for (let node = element.parent; node; node = node.parent) {
    if (typeof node.type === 'string' && StyleSheet.flatten(node.props.style)?.flexDirection === 'row') return node;
  }
  throw new Error('No row above this element.');
}
