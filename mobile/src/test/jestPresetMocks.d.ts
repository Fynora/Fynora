// React Native's Jest preset ships plain JS. Its native-methods stub is shared by every host view
// in tests (measureInWindow never calls back unless a test makes it).
declare module '@react-native/jest-preset/jest/MockNativeMethods' {
  const MockNativeMethods: {
    measure: jest.Mock;
    measureInWindow: jest.Mock;
    measureLayout: jest.Mock;
    setNativeProps: jest.Mock;
    focus: jest.Mock;
    blur: jest.Mock;
  };
  export default MockNativeMethods;
}
