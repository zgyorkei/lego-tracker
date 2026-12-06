// Where a local service finds the app's Firestore: the shared lease's entry for
// the app (read only, from the host's own folder) and the shape of a database id.
// Kept apart from firestoreRest.ts, which pulls in the whole server, so the
// backup service can use both without loading it.

import fs from 'node:fs';
import { isFirestoreLease, parseSettings, settingsFile } from 'desktop-kit/service';

/** "(default)" or a named database: lower case letters, digits and '-', 4 to 63 characters (Firestore's own rule). */
export const DATABASE_ID = /^(\(default\)|[a-z][a-z0-9-]{2,61}[a-z0-9])$/;

export const isDatabaseId = (id: unknown): id is string =>
  typeof id === 'string' && DATABASE_ID.test(id);

/**
 * The app's entry in the shared lease's settings (its project, key file and
 * optional database), or null: the lease is solo or none, or the app is not in
 * it. Read only, from the host's own folder (a service's dataDir is
 * <home>/data/<name>).
 */
export function leaseEntry(home: string, app: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(settingsFile(home), 'utf8'));
  } catch {
    return null;
  }
  const settings = parseSettings(raw);
  if (!isFirestoreLease(settings.lease)) return null;
  return settings.lease.firestore.apps[app] ?? null;
}
