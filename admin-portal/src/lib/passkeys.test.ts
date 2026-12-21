import { describe, it, expect, vi, beforeEach } from 'vitest';
import { startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser';
import { passkeyApi } from '../api/endpoints';
import {
  addPasskey, PasskeyAlreadyOnDevice, PasskeyCancelled, signInWithPasskey, suggestedPasskeyName,
} from './passkeys';

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

vi.mock('../api/endpoints', () => ({
  passkeyApi: {
    signInStart: vi.fn(), signInFinish: vi.fn(), registerStart: vi.fn(), registerFinish: vi.fn(),
  },
}));

const requestOptions = { challenge: 'Y2hhbGxlbmdl', rpId: 'localhost', userVerification: 'required' } as any;
const creationOptions = { challenge: 'Y2hhbGxlbmdl', rp: { id: 'localhost', name: 'Fynora Admin' } } as any;

function domError(name: string) {
  const err = new Error(name);
  err.name = name;
  return err;
}

describe('signInWithPasskey', () => {
  beforeEach(() => vi.clearAllMocks());

  it('hands the server options to the browser and sends its answer back with the ceremony id', async () => {
    vi.mocked(passkeyApi.signInStart).mockResolvedValue({ ceremonyId: 'c-1', options: requestOptions });
    vi.mocked(startAuthentication).mockResolvedValue({ id: 'cred' } as any);
    vi.mocked(passkeyApi.signInFinish).mockResolvedValue({ token: 't' } as any);

    await expect(signInWithPasskey()).resolves.toEqual({ token: 't' });
    expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: requestOptions });
    expect(passkeyApi.signInFinish).toHaveBeenCalledWith('c-1', { id: 'cred' });
  });

  it('turns a closed or timed-out browser prompt into PasskeyCancelled, and sends nothing', async () => {
    vi.mocked(passkeyApi.signInStart).mockResolvedValue({ ceremonyId: 'c-1', options: requestOptions });
    vi.mocked(startAuthentication).mockRejectedValue(domError('NotAllowedError'));
    await expect(signInWithPasskey()).rejects.toBeInstanceOf(PasskeyCancelled);

    vi.mocked(startAuthentication).mockRejectedValue(
      new WebAuthnError({ message: 'x', code: 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY', cause: domError('NotAllowedError') }));
    await expect(signInWithPasskey()).rejects.toBeInstanceOf(PasskeyCancelled);
    expect(passkeyApi.signInFinish).not.toHaveBeenCalled();
  });

  it('passes any other browser error on as it is', async () => {
    vi.mocked(passkeyApi.signInStart).mockResolvedValue({ ceremonyId: 'c-1', options: requestOptions });
    const security = domError('SecurityError');
    vi.mocked(startAuthentication).mockRejectedValue(security);
    await expect(signInWithPasskey()).rejects.toBe(security);
  });
});

describe('addPasskey', () => {
  beforeEach(() => vi.clearAllMocks());

  it('starts with the password and code, then finishes with the browser answer and the name', async () => {
    vi.mocked(passkeyApi.registerStart).mockResolvedValue({ ceremonyId: 'r-1', options: creationOptions });
    vi.mocked(startRegistration).mockResolvedValue({ id: 'new' } as any);
    vi.mocked(passkeyApi.registerFinish).mockResolvedValue({ id: 'p-1' } as any);

    await addPasskey('pw', '123456', 'Laptop');
    expect(passkeyApi.registerStart).toHaveBeenCalledWith('pw', '123456');
    expect(startRegistration).toHaveBeenCalledWith({ optionsJSON: creationOptions });
    expect(passkeyApi.registerFinish).toHaveBeenCalledWith('r-1', { id: 'new' }, 'Laptop');
  });

  it('says so when this device already holds a passkey for the account', async () => {
    vi.mocked(passkeyApi.registerStart).mockResolvedValue({ ceremonyId: 'r-1', options: creationOptions });
    vi.mocked(startRegistration).mockRejectedValue(
      new WebAuthnError({ message: 'x', code: 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED', cause: domError('InvalidStateError') }));
    await expect(addPasskey('pw', null, 'Laptop')).rejects.toBeInstanceOf(PasskeyAlreadyOnDevice);
    expect(passkeyApi.registerFinish).not.toHaveBeenCalled();
  });

  it('does not open the browser prompt when the server refuses the password', async () => {
    vi.mocked(passkeyApi.registerStart).mockRejectedValue({ response: { status: 400 } });
    await expect(addPasskey('wrong', null, 'Laptop')).rejects.toEqual({ response: { status: 400 } });
    expect(startRegistration).not.toHaveBeenCalled();
  });
});

describe('suggestedPasskeyName', () => {
  it.each([
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'Safari on Mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', 'Edge on Windows'],
    ['Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 'Chrome on Android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 'Safari on iPhone or iPad'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox on Linux'],
    ['curl/8.0', 'Browser'],
  ])('%s reads %s', (ua, expected) => {
    expect(suggestedPasskeyName(ua)).toBe(expected);
  });
});
