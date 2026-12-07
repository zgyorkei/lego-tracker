// Where a local service finds the app's Firestore, for lt-prices and lt-backup
// alike: the user's key file variable, else the shared lease's entry for the app
// (read only, from the host's own folder), and the shape of a database id. Kept
// apart from firestoreRest.ts, which pulls in the whole server, so the backup
// service can use all of it without loading that.
//
// Two ways to the app's Firestore, the first one wins:
//   1. BRICK_TRACKER_FIRESTORE_KEY_FILE: the absolute path of a service account
//      key file the user keeps on the PC (outside every repository). Its
//      project is the key's own project_id, unless the lease has an entry for
//      the app that names one. Works on any lease setting, solo included, so a
//      PC that holds every lease itself needs nothing else.
//   2. The shared lease's entry for the app (desktop-kit-service lease app add):
//      its project, key file and optional database.
// The database is the lease entry's, else BRICK_TRACKER_FIRESTORE_DATABASE (only
// with the key file variable), else "(default)" with a warning. A key file
// that cannot be used and a database id that is not one are refused, never
// guessed around. Nothing here reads a key file's contents: desktop-kit does,
// only to sign in, and no key store is involved.

import fs from 'node:fs';
import path from 'node:path';
import {
  isFirestoreLease,
  leaseFirestoreOf,
  parseSettings,
  settingsFile,
  type ServiceContext,
} from 'desktop-kit/service';

/**
 * The service account key the services read Firestore with: the user sets this
 * on the PC to the absolute path of the key's JSON file (a path, not the key:
 * setx cuts a value at 1024 characters and a key is about 2.4 KB). It is read
 * only when a run signs in, and kept nowhere. While it is set it wins over the
 * lease's key file.
 */
export const KEY_VARIABLE = 'BRICK_TRACKER_FIRESTORE_KEY_FILE';
/**
 * The Firestore database the services read, when the key file variable is used
 * and the lease names no database for the app: the id (not a secret) of the
 * named database the website's VITE_FIREBASE_DATABASE_ID points at. Without it
 * a service reads "(default)", which is empty for an app whose data lives in a
 * named database.
 */
export const DATABASE_VARIABLE = 'BRICK_TRACKER_FIRESTORE_DATABASE';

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

export type Env = Record<string, string | undefined>;

/** How a service reaches the app's Firestore: its project, database and an access token (leaseFirestoreOf). */
export type FirestoreTarget = NonNullable<ReturnType<typeof leaseFirestoreOf>>;

/** What the kit's sign-in takes besides the key file variable (a stub fetch and clock for tests). */
export type TargetTokenOptions = Omit<
  NonNullable<Parameters<typeof leaseFirestoreOf>[1]>,
  'keyFileVariable' | 'env'
>;

/**
 * What each service says when there is no way to Firestore, in its own words
 * (the backup says "nothing is backed up", the price refresh "no prices are
 * refreshed"). None of them quotes a key file's path or contents.
 */
export interface TargetMessages {
  /** Neither the key file variable nor a lease entry for the app. */
  notSetUp: string;
  /** The key file variable is set, but it names no usable key (and the lease has no entry for the app). */
  keyUnusable: string;
  /** The key file variable is used, the lease names no database and none is set here: "(default)" is read. */
  defaultDatabase: string;
  /** The database variable is set to something that is not a database id: refused, so the wrong database is never read. */
  databaseUnusable: string;
}

/** What to say when there is no way to Firestore: the variable is set but unusable, or nothing is set up. */
export const noFirestoreNote = (messages: TargetMessages, env: Env = process.env): string =>
  env[KEY_VARIABLE]?.trim() ? messages.keyUnusable : messages.notSetUp;

/**
 * The kit's answer with the database settled. leaseFirestoreOf gives "(default)"
 * when the lease names no database, which is right for the lease's own key but
 * wrong for the user's key file variable with an app whose data lives in a named
 * database: so when that variable is used and the lease names none,
 * BRICK_TRACKER_FIRESTORE_DATABASE names it (an invalid id is refused: null),
 * and without it "(default)" stays with one warning that names the variable.
 * A database the lease names always wins.
 */
export function settleDatabase(
  found: FirestoreTarget | null,
  leaseDatabase: string | undefined,
  messages: TargetMessages,
  env: Env = process.env,
  warn: (message: string) => void = () => {}
): FirestoreTarget | null {
  if (!found || leaseDatabase !== undefined || !env[KEY_VARIABLE]?.trim()) return found;
  const named = env[DATABASE_VARIABLE]?.trim();
  if (!named) {
    warn(messages.defaultDatabase);
    return found;
  }
  if (!isDatabaseId(named)) {
    warn(messages.databaseUnusable);
    return null;
  }
  return { ...found, databaseId: named };
}

/**
 * The app's Firestore for a service, or null (and a warning in words) when there
 * is no way to it: the key file variable, else the lease's entry, with the
 * database settled as above.
 */
export function resolveFirestoreTarget(
  ctx: Pick<ServiceContext, 'app' | 'dataDir'>,
  messages: TargetMessages,
  env: Env = process.env,
  warn: (message: string) => void = () => {},
  tokenOptions: TargetTokenOptions = {}
): FirestoreTarget | null {
  const found = leaseFirestoreOf(ctx, { ...tokenOptions, keyFileVariable: KEY_VARIABLE, env });
  if (!found) {
    warn(noFirestoreNote(messages, env));
    return null;
  }
  let leaseDatabase: string | undefined;
  try {
    leaseDatabase = leaseEntry(path.resolve(ctx.dataDir, '..', '..'), ctx.app)?.databaseId;
  } catch {
    // The kit read the same settings and found a way, so a lease entry that cannot be read names no database.
  }
  return settleDatabase(found, leaseDatabase, messages, env, warn);
}
