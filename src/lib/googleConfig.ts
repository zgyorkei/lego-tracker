import { ENV_NAMES, readEnv } from '../../lib/envSettings';
import { isDesktopApp } from './platform';

// The website's own Google sign-in, for reading a PC's copy through Google
// Drive (local-storage plan, Phase 6): the Web client id from
// ENV_NAMES.googleClientId, or null.
const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

function resolveGoogleClientId(): string | null {
  const id = readEnv(import.meta.env, ENV_NAMES.googleClientId);
  if (isDesktopApp || !id) return null;
  return CLIENT_ID_RE.test(id) ? id : null;
}

/** The Google Web client id this website signs in with, or null when it has none. */
export const googleClientId = resolveGoogleClientId();
