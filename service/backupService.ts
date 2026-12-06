// The lt-backup service's start (service/backup.mjs is the module the
// desktop-kit service host imports): a daily backup of the account's Firestore
// data on this PC, the Chrome app's counterpart of the desktop app's 7 daily
// backups. desktop-kit/service's startServiceBackup keeps it in the desktop's
// format and layout (state.json, the newest copy, and backup/state-<day>.bak,
// one a day, the newest 7), read over Firestore's REST API as a service
// account: the key file BRICK_TRACKER_FIRESTORE_KEY_FILE names, else the
// shared lease's. With the key file variable the database is the lease's if it
// names one, else BRICK_TRACKER_FIRESTORE_DATABASE, else "(default)" with a
// warning (the app's data lives in a named database).
//
// Routes, at http://127.0.0.1:47380/services/lt-backup/:
//   GET  /status   the last run, the last good one, the newest daily file's day
//   POST /run      back up now (202), or 409 while one runs
//   GET  /files    the copies on this PC, newest first

import path from 'node:path';
import {
  leaseFirestoreOf,
  startServiceBackup,
  type FirestoreReader,
  type RestCopySpec,
  type ServiceContext,
} from 'desktop-kit/service';
import { isValidDocId } from '../lib/data/ids.js';
import { isDatabaseId, leaseEntry } from './firestoreTarget';

export const APP = 'lego-tracker';
export const SERVICE = 'lt-backup';
/** After the 04:00 price refresh, so the backup has the day's prices. */
export const BACKUP_AT = '05:00';
export const UID_VARIABLE = 'BRICK_TRACKER_UID';
export const DIR_VARIABLE = 'BRICK_TRACKER_BACKUP_DIR';
/**
 * The service account key the backup reads Firestore with: the user sets this
 * on the PC to the absolute path of the key's JSON file (a path, not the key:
 * setx cuts a value at 1024 characters and a key is about 2.4 KB). It is read
 * only when a run signs in, and kept nowhere. While it is set it wins over the
 * lease's key file.
 */
export const KEY_VARIABLE = 'BRICK_TRACKER_FIRESTORE_KEY_FILE';
/**
 * The Firestore database the backup reads, when the key file variable is used
 * and the lease names no database for the app: the id (not a secret) of the
 * named database the website's VITE_FIREBASE_DATABASE_ID points at. Without it
 * the backup reads "(default)", which is empty for an app whose data lives in a
 * named database.
 */
export const DATABASE_VARIABLE = 'BRICK_TRACKER_FIRESTORE_DATABASE';
/** Where the lt-prices service keeps the account the Chrome app named. */
export const ACCOUNT_DOC = 'localService/lego-tracker';

export const NOT_SET_UP = `Firestore is not set up for lego-tracker in this PC's service: set ${KEY_VARIABLE} to the path of the service account key file, or add the app to the shared lease (desktop-kit-service lease app add lego-tracker ...)`;
/** The variable is set, but there is nothing to read Firestore with: no file, or a key without a project. */
export const KEY_UNUSABLE = `${KEY_VARIABLE} is set, but it does not name a service account key file with a project_id (and the lease has no entry for lego-tracker): nothing is backed up`;
/** The key file variable is used, the lease names no database and none is set here: "(default)" is read. */
export const DEFAULT_DATABASE_WARNING = `${KEY_VARIABLE} is used and the lease names no Firestore database for lego-tracker, so the backup reads the (default) database. If Brick Tracker keeps its data in a named database, set ${DATABASE_VARIABLE} to its id (the website's VITE_FIREBASE_DATABASE_ID)`;
/** The database variable is set to something that is not a database id: refused, so the wrong database is never read. */
export const DATABASE_UNUSABLE = `${DATABASE_VARIABLE} is set, but it is not a Firestore database id ("(default)" or a name of lower case letters, digits and '-'): nothing is backed up`;
export const NO_ACCOUNT =
  'No account to back up yet: set BRICK_TRACKER_UID on this PC, or open Brick Tracker on a PC where the price refresh service runs';

type Env = Record<string, string | undefined>;

/**
 * What the backup holds of an account: its sets with their price history, its
 * settings, its planned list and its registries with their reservations, as the
 * desktop app's copy and its registry and planned-list backups do. Price rows
 * are only ever created, each with the server's createdAt, so a set's history
 * is read whole once and then only its new rows.
 */
export function backupSpec(uid: string): Omit<RestCopySpec, 'source'> {
  return {
    docs: [`users/${uid}`, `userSettings/${uid}`],
    queries: [
      {
        collection: 'sets',
        where: { userId: uid },
        subcollections: [{ id: 'priceHistory', appendOnly: 'createdAt' }],
      },
      { collection: 'plannedLists', where: { userId: uid } },
      { collection: 'registries', where: { userId: uid }, subcollections: ['reservations'] },
    ],
  };
}

/** The account: BRICK_TRACKER_UID, else the one the Chrome app named through lt-prices. */
export async function backupAccount(
  reader: Pick<FirestoreReader, 'get'>,
  env: Env = process.env,
  warn: (message: string) => void = () => {}
): Promise<string | null> {
  const fromEnv = env[UID_VARIABLE]?.trim();
  if (fromEnv) {
    if (isValidDocId(fromEnv)) return fromEnv;
    warn(`${UID_VARIABLE} is not a Firebase user id; it is ignored`);
  }
  const uid = (await reader.get(ACCOUNT_DOC))?.uid;
  return isValidDocId(uid) ? uid : null;
}

/** BRICK_TRACKER_BACKUP_DIR (an absolute path outside any repository), else the service's own folder. */
export const backupRoot = (env: Env = process.env): string | undefined =>
  env[DIR_VARIABLE]?.trim() || undefined;

/** What to say when there is no way to Firestore: the variable is set but unusable, or nothing is set up. */
export const noFirestoreNote = (env: Env = process.env): string =>
  env[KEY_VARIABLE]?.trim() ? KEY_UNUSABLE : NOT_SET_UP;

/** How the service reaches the app's Firestore: its project, database and an access token (leaseFirestoreOf). */
export type BackupTarget = NonNullable<ReturnType<typeof leaseFirestoreOf>>;

/**
 * The kit's answer with the database settled. leaseFirestoreOf gives "(default)"
 * when the lease names no database, which is right for the lease's own key but
 * wrong for the user's key file variable with an app whose data lives in a named
 * database: so when that variable is used and the lease names none,
 * BRICK_TRACKER_FIRESTORE_DATABASE names it (an invalid id is refused: null),
 * and without it "(default)" stays with one warning that names the variable.
 * A database the lease names always wins.
 */
export function backupDatabase(
  found: BackupTarget | null,
  leaseDatabase: string | undefined,
  env: Env = process.env,
  warn: (message: string) => void = () => {}
): BackupTarget | null {
  if (!found || leaseDatabase !== undefined || !env[KEY_VARIABLE]?.trim()) return found;
  const named = env[DATABASE_VARIABLE]?.trim();
  if (!named) {
    warn(DEFAULT_DATABASE_WARNING);
    return found;
  }
  if (!isDatabaseId(named)) {
    warn(DATABASE_UNUSABLE);
    return null;
  }
  return { ...found, databaseId: named };
}

/** The app's Firestore for the backup, or null (and a warning in words) when there is no way to it. */
export function backupFirestore(
  ctx: Pick<ServiceContext, 'app' | 'dataDir'>,
  env: Env = process.env,
  warn: (message: string) => void = () => {}
): BackupTarget | null {
  const found = leaseFirestoreOf(ctx, { keyFileVariable: KEY_VARIABLE, env });
  if (!found) {
    warn(noFirestoreNote(env));
    return null;
  }
  let leaseDatabase: string | undefined;
  try {
    leaseDatabase = leaseEntry(path.resolve(ctx.dataDir, '..', '..'), ctx.app)?.databaseId;
  } catch {
    // The kit read the same settings and found a way, so a lease entry that cannot be read names no database.
  }
  return backupDatabase(found, leaseDatabase, env, warn);
}

export function startBackup(ctx: ServiceContext, env: Env = process.env) {
  const firestore = backupFirestore(ctx, env, (m) => ctx.log.warn(m));
  const backup = startServiceBackup(ctx, {
    firestore,
    account: (reader) => backupAccount(reader, env, (m) => ctx.log.warn(m)),
    spec: backupSpec,
    root: backupRoot(env),
    at: BACKUP_AT,
    noAccount: NO_ACCOUNT,
  });
  return { stop: backup.stop, http: backup.http };
}
