// Expo's default Metro config, wrapped by Sentry's. The wrapper stamps each bundle with a debug ID,
// which is how the source map an EAS build uploads is matched to a later crash report. Without it a
// report from a store build shows only "index.android.bundle, line 1".
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

module.exports = getSentryExpoConfig(__dirname);
