import { createRef, type ComponentRef } from 'react';
import { PixelRatio, Platform, type View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { shareFileAndCleanUp } from './shareFile';
import { shareCard } from './shareCard';

jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn() }));
jest.mock('./shareFile', () => ({ shareFileAndCleanUp: jest.fn() }));
jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
  },
}));

const capture = captureRef as jest.Mock;
const share = shareFileAndCleanUp as jest.Mock;
const URI = 'file:///cache/ReactNative-snapshot-image123.png';

beforeEach(() => {
  capture.mockReset().mockResolvedValue(URI);
  share.mockReset().mockResolvedValue(undefined);
});

describe('shareCard', () => {
  it('captures only the card as a PNG and shares that file', async () => {
    const ref = createRef<ComponentRef<typeof View>>();
    await expect(shareCard(ref)).resolves.toBe('shared');
    expect(capture).toHaveBeenCalledWith(ref, expect.objectContaining({ format: 'png', result: 'tmpfile' }));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ uri: URI }), { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share QR' });
  });

  it('on iOS asks for 1080 by 1440 pixels, since iOS reads the size in points and multiplies by the screen scale', async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    const ratio = jest.spyOn(PixelRatio, 'get').mockReturnValue(3);
    try {
      await shareCard(createRef<ComponentRef<typeof View>>());
      expect(capture).toHaveBeenCalledWith(expect.anything(), { format: 'png', result: 'tmpfile', width: 360, height: 480 });
    } finally {
      ratio.mockRestore();
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });

  it('on Android asks for 1080 by 1440 directly, since Android reads the size in pixels', async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const ratio = jest.spyOn(PixelRatio, 'get').mockReturnValue(3);
    try {
      await shareCard(createRef<ComponentRef<typeof View>>());
      expect(capture).toHaveBeenCalledWith(expect.anything(), { format: 'png', result: 'tmpfile', width: 1080, height: 1440 });
    } finally {
      ratio.mockRestore();
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });

  it('says it failed, and logs nothing, when the card cannot be captured', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    capture.mockRejectedValue(new Error(`could not write ${URI}`));
    await expect(shareCard(createRef<ComponentRef<typeof View>>())).resolves.toBe('failed');
    expect(share).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore();
    warn.mockRestore();
  });

  it('says it failed when the share sheet cannot open', async () => {
    share.mockRejectedValue(new Error('Sharing is not available on this device.'));
    await expect(shareCard(createRef<ComponentRef<typeof View>>())).resolves.toBe('failed');
  });
});
