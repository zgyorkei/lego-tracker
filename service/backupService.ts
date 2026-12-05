// The lt-backup service's start (service/backup.mjs is the module the
// desktop-kit service host imports): a daily backup of the account's Firestore
// data on this PC, the Chrome app's counterpart of the desktop app's 7 daily
// backups. desktop-kit/service's startServiceBackup keeps it in the desktop's
// format and layout (state.json, the newest copy, and backup/state-<day>.bak,
// one a day, the newest 7), read over Firestore's REST API as the lease's
// service account.
//
// Routes, at http://127.0.0.1:47380/services/lt-backup/:
//   GET  /status   the last run, the last good one, the newest daily file's day
//   POST /run      back up now (202), or 409 while one runs
//   GET  /files    the copies on this PC, newest first

import {
  leaseFirestoreOf,
  startServiceBackup,
  type FirestoreReader,
  type RestCopySpec,
  type ServiceContext,
} from 'desktop-kit/service';
import { isValidDocId } from '../lib/data/ids.js';

export const APP = 'lego-tracker';
export const SERVICE = 'lt-backup';
/** After the 04:00 price refresh, so the backup has the day's prices. */
export const BACKUP_AT = '05:00';
export const UID_VARIABLE = 'BRICK_TRACKER_UID';
export const DIR_VARIABLE = 'BRICK_TRACKER_BACKUP_DIR';
/** Where the lt-prices service keeps the account the Chrome app named. */
export const ACCOUNT_DOC = 'localService/lego-tracker';

export const NOT_SET_UP =
  "Firestore is not set up for lego-tracker in this PC's service: add the app to the shared lease (desktop-kit-service lease app add lego-tracker ...)";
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

export function startBackup(ctx: ServiceContext, env: Env = process.env) {
  const firestore = leaseFirestoreOf(ctx);
  if (!firestore) ctx.log.warn(NOT_SET_UP);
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
