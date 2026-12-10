import { createRef, type ComponentRef } from 'react';
import type { View } from 'react-native';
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
  it('captures only the card as a 1080 by 1440 PNG and shares that file', async () => {
    const ref = createRef<ComponentRef<typeof View>>();
    await expect(shareCard(ref)).resolves.toBe('shared');
    expect(capture).toHaveBeenCalledWith(ref, { format: 'png', result: 'tmpfile', width: 1080, height: 1440 });
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ uri: URI }), { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share QR' });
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
