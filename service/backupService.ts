// The lt-backup service's start (service/backup.mjs is the module the
// desktop-kit service host imports): a daily backup of the account's Firestore
// data on this PC, the Chrome app's counterpart of the desktop app's 7 daily
// backups. desktop-kit/service's startServiceBackup keeps it in the desktop's
// format and layout (state.json, the newest copy, and backup/state-<day>.bak,
// one a day, the newest 7), read over Firestore's REST API as a service
// account: the key file BRICK_TRACKER_FIRESTORE_KEY_FILE names, else the
// shared lease's. With the key file variable the database is the lease's if it
// names one, else BRICK_TRACKER_FIRESTORE_DATABASE, else "(default)" with a
// warning (the app's data lives in a named database). Which of those it is
// settled in service/firestoreTarget.ts, which lt-prices uses too; this file
// holds only what the backup says about it.
//
// Routes, at http://127.0.0.1:47380/services/lt-backup/:
//   GET  /status   the last run, the last good one, the newest daily file's day
//   POST /run      back up now (202), or 409 while one runs
//   GET  /files    the copies on this PC, newest first

import {
  startServiceBackup,
  type FirestoreReader,
  type RestCopySpec,
  type ServiceContext,
} from 'desktop-kit/service';
import { isValidDocId } from '../lib/data/ids.js';
import { createQuotaMemory, quotaAwareFetch, type QuotaMemory } from '../src/lib/quotaReset';
import {
  DATABASE_VARIABLE,
  KEY_VARIABLE,
  noFirestoreNote as targetNote,
  resolveFirestoreTarget,
  settleDatabase,
  type FirestoreTarget,
  type TargetMessages,
} from './firestoreTarget';

// The variables are the services' shared ones (service/firestoreTarget.ts), kept
// exported here for what already imports them from the backup.
export { DATABASE_VARIABLE, KEY_VARIABLE };

export const APP = 'lego-tracker';
export const SERVICE = 'lt-backup';
/** After the 04:00 price refresh, so the backup has the day's prices. */
export const BACKUP_AT = '05:00';
export const UID_VARIABLE = 'BRICK_TRACKER_UID';
export const DIR_VARIABLE = 'BRICK_TRACKER_BACKUP_DIR';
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

/**
 * How soon a failed run is tried again, 3 hours (LT.FIRESTORE-QUOTA.FIX-4).
 * desktop-kit's own default is 30 minutes, which from 05:00 means about 38
 * attempts a day while it keeps failing, and a run that fails after its reads
 * has already spent them: each attempt would read everything since the last
 * good copy again, against Firestore's free 50,000 reads a day (reset at
 * midnight Pacific time). 3 hours leaves 7 attempts from 05:00 to midnight,
 * still enough to catch up once Firestore or the network is back.
 */
export const BACKUP_RETRY_MS = 3 * 60 * 60 * 1000;
/**
 * The most history reads one run makes, 3,000 (LT.FIRESTORE-QUOTA.FIX-4;
 * desktop-kit's default is 10,000). A first or rebuilt copy reads each set's
 * price history whole, which can be most of a day's free reads on every PC
 * running the service. The kit stops reading when the budget is spent and
 * carries the rest to the next day's run ("subcollections for a later run"),
 * so a first copy takes a few days instead of one big day. A healthy day only
 * reads each set's new rows (about 230 reads), far below it.
 */
export const BACKUP_READ_BUDGET = 3_000;

/** What the backup says when there is no way to Firestore (the resolver's words are the services' own). */
export const BACKUP_MESSAGES: TargetMessages = {
  notSetUp: NOT_SET_UP,
  keyUnusable: KEY_UNUSABLE,
  defaultDatabase: DEFAULT_DATABASE_WARNING,
  databaseUnusable: DATABASE_UNUSABLE,
};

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
export const noFirestoreNote = (env: Env = process.env): string => targetNote(BACKUP_MESSAGES, env);

/** How the service reaches the app's Firestore: its project, database and an access token (leaseFirestoreOf). */
export type BackupTarget = FirestoreTarget;

/** The kit's answer with the database settled (settleDatabase), in the backup's words. */
export const backupDatabase = (
  found: BackupTarget | null,
  leaseDatabase: string | undefined,
  env: Env = process.env,
  warn: (message: string) => void = () => {}
): BackupTarget | null => settleDatabase(found, leaseDatabase, BACKUP_MESSAGES, env, warn);

/** The app's Firestore for the backup, or null (and a warning in words) when there is no way to it. */
export const backupFirestore = (
  ctx: Pick<ServiceContext, 'app' | 'dataDir'>,
  env: Env = process.env,
  warn: (message: string) => void = () => {}
): BackupTarget | null => resolveFirestoreTarget(ctx, BACKUP_MESSAGES, env, warn);

/**
 * The backup's memory of Firestore's free quota being used up (LT.FIRESTORE-QUOTA.FIX-8):
 * while it is out the kit's reader sends nothing (its own retry, every 3 hours, then ends
 * at once, with the sentence as the run's note), and the service's status line says when it
 * is back. The retry itself stays the kit's, with its lease.
 */
export function backupQuota(ctx: Pick<ServiceContext, 'log' | 'status'>): {
  memory: QuotaMemory;
  stop: () => void;
} {
  // The memory lets go by itself only when asked, and the kit asks only at its next try (up to 3
  // hours later), so a timer asks once the time has passed and the status line clears then.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const memory: QuotaMemory = createQuotaMemory({
    onChange: (state) => {
      clearTimeout(timer);
      if (state) {
        ctx.log.warn(`backup: ${state.text}; nothing is read until then`);
        ctx.status(state.text);
        timer = setTimeout(
          () => memory.out(),
          Math.max(0, state.until.getTime() - Date.now()) + 1000
        );
        timer.unref();
      } else {
        ctx.log.info('backup: the Firebase quota is back');
        ctx.status();
      }
    },
  });
  return { memory, stop: () => clearTimeout(timer) };
}

export function startBackup(ctx: ServiceContext, env: Env = process.env, fetchImpl?: typeof fetch) {
  const firestore = backupFirestore(ctx, env, (m) => ctx.log.warn(m));
  const quota = backupQuota(ctx);
  const backup = startServiceBackup(ctx, {
    firestore,
    fetch: quotaAwareFetch(quota.memory, fetchImpl),
    account: (reader) => backupAccount(reader, env, (m) => ctx.log.warn(m)),
    spec: backupSpec,
    root: backupRoot(env),
    at: BACKUP_AT,
    retryMs: BACKUP_RETRY_MS,
    budget: BACKUP_READ_BUDGET,
    noAccount: NO_ACCOUNT,
  });
  return {
    stop: () => {
      quota.stop();
      return backup.stop();
    },
    http: backup.http,
  };
}
