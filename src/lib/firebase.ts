import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  Bytes,
  GeoPoint,
  Timestamp,
  clearIndexedDbPersistence,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  terminate,
  updateDoc,
  waitForPendingWrites,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { openFirestore, type FirestoreApi } from 'desktop-kit/sync';
import { firebaseConfig } from './firebaseConfig';
import { offlineCacheFor, signOutAndClearOfflineCopy } from './offlineCopy';
import { isDesktopApp } from './platform';

// The Firebase app starts on first use, not at import, so a copy without a
// project (main.tsx then shows the setup instructions, and later the desktop
// app's "On this PC only" mode) can still load modules that import this one.

/** Whether this copy has a Firebase project at all. */
export const firebaseAvailable = firebaseConfig !== null;

/** Where this page keeps Firestore's offline copy (see offlineCacheFor). */
export const offlineCache = offlineCacheFor(isDesktopApp);

let app: FirebaseApp | null = null;
let db: Firestore | null = null;
let auth: Auth | null = null;

function firebaseApp(): FirebaseApp {
  if (!firebaseConfig)
    throw new Error('No Firebase project is configured (see src/lib/firebaseConfig.ts).');
  return (app ??= initializeApp(firebaseConfig));
}

/** The Firestore functions desktop-kit's openFirestore uses, from this app's own SDK. */
const firestoreApi = (): FirestoreApi => ({
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  doc,
  collection,
  query,
  where,
  onSnapshot,
  getDocFromServer,
  getDocsFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  runTransaction,
  serverTimestamp,
  waitForPendingWrites,
  Timestamp,
  GeoPoint,
  Bytes,
});

/**
 * The project's Firestore database (the named one when configured), opened
 * through desktop-kit's openFirestore: on disk on the website and the phone,
 * in memory on the desktop's page.
 */
export function getDb(): Firestore {
  return (db ??= openFirestore(firestoreApi(), firebaseApp(), {
    databaseId: firebaseConfig!.firestoreDatabaseId,
    cache: offlineCache,
  }));
}

export function getFirebaseAuth(): Auth {
  return (auth ??= getAuth(firebaseApp()));
}

/**
 * Signs out of Firebase and, on the website, removes Firestore's offline copy
 * from this browser (kept while edits are still unsent; see
 * signOutAndClearOfflineCopy). The next getDb() opens a fresh instance.
 */
export async function signOutClearingOfflineCopy(signOut: () => Promise<void>): Promise<void> {
  const current = db;
  if (!current || offlineCache !== 'persistent') return signOut();
  await signOutAndClearOfflineCopy(
    { waitForPendingWrites, terminate, clearIndexedDbPersistence },
    current,
    signOut,
    {
      onTerminated: () => {
        if (db === current) db = null;
      },
    }
  );
}
