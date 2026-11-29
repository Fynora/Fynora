/**
 * An app-and-build label the backend stores as "<platform> <version>" (V343 `reviewOfferClient`,
 * from the request's own X-Client-Platform / X-App-Version headers), in words: "Android app 1.2.2".
 * UNKNOWN is a request that named no platform. Any other unknown platform is shown as sent
 * rather than guessed at; the version is kept verbatim.
 */
const PLATFORMS: Record<string, string> = {
  WEB: 'Web app',
  MOBILE_ANDROID: 'Android app',
  MOBILE_IOS: 'iPhone app',
  // The request named no platform: an app build from before the platform header (2026-09-04).
  UNKNOWN: 'App not identified',
};

export function describeClient(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const space = raw.indexOf(' ');
  const platform = space < 0 ? raw : raw.slice(0, space);
  const version = space < 0 ? '' : raw.slice(space + 1);
  const name = PLATFORMS[platform] ?? platform;
  return version ? `${name} ${version}` : `${name}, version not sent`;
}
