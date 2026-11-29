import { describe, expect, it } from 'vitest';
import { describeClient } from './clientLabel';

describe('describeClient', () => {
  it('names the app and keeps the build verbatim', () => {
    expect(describeClient('MOBILE_ANDROID 1.2.2')).toBe('Android app 1.2.2');
    expect(describeClient('MOBILE_IOS 1.0.0')).toBe('iPhone app 1.0.0');
    expect(describeClient('WEB 1a2b3c4')).toBe('Web app 1a2b3c4');
  });

  it('says when no build was sent', () => {
    expect(describeClient('MOBILE_ANDROID')).toBe('Android app, version not sent');
    expect(describeClient('UNKNOWN')).toBe('App not identified, version not sent');
  });

  it('shows an unknown platform as sent, and nothing for none', () => {
    expect(describeClient('MOBILE_TV 2.0')).toBe('MOBILE_TV 2.0');
    expect(describeClient(null)).toBeNull();
    expect(describeClient('')).toBeNull();
  });
});
