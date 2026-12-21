import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser';
import { passkeyApi, type PasskeyDto } from '../api/endpoints';

/**
 * Admin passkeys (V383). The browser's half of adding a passkey and signing in with one: the server
 * sends WebAuthn options, the browser's own passkey prompt (Touch ID, Windows Hello, a phone, a
 * security key) answers them, and the answer goes back to the server to check.
 */

/** Whether this browser can use passkeys at all; the buttons are hidden when it cannot. */
export function passkeysSupported(): boolean {
  return browserSupportsWebAuthn();
}

/** The person closed the browser's passkey prompt, or let it time out: not an error to show. */
export class PasskeyCancelled extends Error {
  constructor() {
    super('Passkey cancelled');
    this.name = 'PasskeyCancelled';
  }
}

/** The authenticator already holds a passkey for this account (the server lists it as excluded). */
export class PasskeyAlreadyOnDevice extends Error {
  readonly cause: unknown;

  constructor(cause: unknown) {
    super('This device already has a passkey for your account.');
    this.name = 'PasskeyAlreadyOnDevice';
    this.cause = cause;
  }
}

function cancelledOrSame(err: unknown): unknown {
  const name = (err as { name?: string })?.name;
  const causeName = (err as { cause?: { name?: string } })?.cause?.name;
  if (name === 'NotAllowedError' || causeName === 'NotAllowedError' || name === 'AbortError'
      || (err instanceof WebAuthnError && err.code === 'ERROR_CEREMONY_ABORTED')) {
    return new PasskeyCancelled();
  }
  return err;
}

/** Signs in with a passkey and returns the same response a password sign-in gives. */
export async function signInWithPasskey() {
  const { ceremonyId, options } = await passkeyApi.signInStart();
  let credential;
  try {
    credential = await startAuthentication({ optionsJSON: options });
  } catch (err) {
    throw cancelledOrSame(err);
  }
  return passkeyApi.signInFinish(ceremonyId, credential);
}

/** Adds a passkey to the signed-in admin's account. The password (and the code, once two-step is
 *  on) is asked for first, by the server, because a passkey signs in on its own. */
export async function addPasskey(currentPassword: string, code: string | null, name: string): Promise<PasskeyDto> {
  const { ceremonyId, options } = await passkeyApi.registerStart(currentPassword, code);
  let credential;
  try {
    credential = await startRegistration({ optionsJSON: options });
  } catch (err) {
    if (err instanceof WebAuthnError && err.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
      throw new PasskeyAlreadyOnDevice(err);
    }
    throw cancelledOrSame(err);
  }
  return passkeyApi.registerFinish(ceremonyId, credential, name);
}

/** A best guess at a name for the passkey being added, from the browser and system: the admin can
 *  change it before saving. */
export function suggestedPasskeyName(userAgent: string = navigator.userAgent): string {
  const ua = userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : 'Browser';
  const system = /iPhone|iPad/.test(ua) ? 'iPhone or iPad'
    : /Android/.test(ua) ? 'Android'
    : /Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows'
    : /Linux/.test(ua) ? 'Linux'
    : null;
  return system ? `${browser} on ${system}` : browser;
}
