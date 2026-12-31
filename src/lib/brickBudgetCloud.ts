// BrickBudget's synced copy of the magazines, read-only (LT.MAGAZINES.MAKE, the phone's route; the user, 17 Dec:
// "the PC asks BrickBudget on this PC, and the phone reads BrickBudget's synced copy, read-only").
//
// BrickBudget keeps its data in its own Firebase project, not Brick Tracker's, under users/{uid} of its own sign-in.
// So this page opens a second, named Firebase app from the non-secret VITE_BRICKBUDGET_FIREBASE_CONFIG (BrickBudget's
// web config as JSON, with an optional firestoreDatabaseId), and the user connects it once with a Google click (a
// popup, as Brick Tracker's own sign-in). Its session is that app's own, kept by Firebase in this browser; Brick
// Tracker's sign-out ends it too. Firestore is opened with a memory cache: nothing of BrickBudget's is written to
// this browser's disk, and nothing is ever written to BrickBudget (no write call exists here; the listeners only
// read users/{uid}/magazines and users/{uid}/meta/magazines).

import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  collection,
  doc,
  initializeFirestore,
  memoryLocalCache,
  onSnapshot,
  type Firestore,
} from 'firebase/firestore';
import { cloudNewIds, readCloudIssues, type MagazineIssue } from './magazines';

export interface BrickBudgetCloudConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  messagingSenderId?: string;
  storageBucket?: string;
  firestoreDatabaseId: string;
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const DATABASE_ID = /^[a-z][a-z0-9-]{0,62}$|^\(default\)$/;

/** BrickBudget's Firebase web config from VITE_BRICKBUDGET_FIREBASE_CONFIG, or null when it is not set or not one. */
export function readCloudConfig(raw: string | undefined | null): BrickBudgetCloudConfig | null {
  if (!raw || !raw.trim()) return null;
  let r: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    r = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const apiKey = text(r.apiKey);
  const authDomain = text(r.authDomain);
  const projectId = text(r.projectId);
  const appId = text(r.appId);
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  const databaseId = text(r.firestoreDatabaseId) ?? '(default)';
  if (!DATABASE_ID.test(databaseId)) return null;
  const config: BrickBudgetCloudConfig = {
    apiKey,
    authDomain,
    projectId,
    appId,
    firestoreDatabaseId: databaseId,
  };
  const sender = text(r.messagingSenderId);
  const bucket = text(r.storageBucket);
  if (sender) config.messagingSenderId = sender;
  if (bucket) config.storageBucket = bucket;
  return config;
}

export const BRICKBUDGET_CLOUD = readCloudConfig(
  import.meta.env.VITE_BRICKBUDGET_FIREBASE_CONFIG as string | undefined
);

const APP_NAME = 'brickbudget-magazines';
let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

function cloudApp(): FirebaseApp {
  const c = BRICKBUDGET_CLOUD;
  if (!c) throw new Error('BrickBudget is not set up here (VITE_BRICKBUDGET_FIREBASE_CONFIG).');
  if (app) return app;
  // The database id is Firestore's, not part of the app's options.
  const { apiKey, authDomain, projectId, appId, messagingSenderId, storageBucket } = c;
  return (app = initializeApp(
    { apiKey, authDomain, projectId, appId, messagingSenderId, storageBucket },
    APP_NAME
  ));
}

const cloudAuth = () => (auth ??= getAuth(cloudApp()));
const cloudDb = () =>
  (db ??= initializeFirestore(
    cloudApp(),
    { localCache: memoryLocalCache() },
    BRICKBUDGET_CLOUD!.firestoreDatabaseId
  ));

export interface CloudAccount {
  uid: string;
  /** What the view names the account by. */
  name: string | null;
}

/** Follows who is connected to BrickBudget in this browser (null: nobody). */
export function watchCloudAccount(onChange: (account: CloudAccount | null) => void): () => void {
  return onAuthStateChanged(cloudAuth(), (u) =>
    onChange(u ? { uid: u.uid, name: u.email ?? u.displayName ?? null } : null)
  );
}

/** Connects BrickBudget's account with Google (a click must call this: the popup is blocked otherwise). */
export async function connectBrickBudget(): Promise<void> {
  await signInWithPopup(cloudAuth(), new GoogleAuthProvider());
}

/** Ends the BrickBudget connection in this browser (also at Brick Tracker's sign-out). */
export async function disconnectBrickBudget(): Promise<void> {
  if (!BRICKBUDGET_CLOUD) return;
  try {
    await signOut(cloudAuth());
  } catch {
    // Nothing to end, or Firebase could not start here: there is no session to keep either way.
  }
}

/** A connect failure in the user's words, or null when the user closed the popup. */
export function connectErrorText(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return null;
  if (code === 'auth/popup-blocked')
    return 'The browser blocked the sign-in window. Allow pop-ups and try again.';
  if (code === 'auth/unauthorized-domain')
    return "BrickBudget's Firebase project does not allow sign-in from this address yet.";
  if (code === 'auth/network-request-failed') return 'No connection. Try again when online.';
  return `Could not connect BrickBudget${typeof code === 'string' ? ` (${code})` : ''}.`;
}

export interface CloudMagazines {
  issues?: MagazineIssue[];
  newIds?: string[];
  error?: string | null;
}

/** The words for a listener that failed: a refusal says whose rules, anything else is a plain failure. */
export function cloudFailureText(err: unknown): string {
  return (err as { code?: unknown } | null)?.code === 'permission-denied'
    ? "This account cannot read BrickBudget's magazines."
    : "Could not read BrickBudget's magazines.";
}

/**
 * What a magazines snapshot tells the view. An empty answer from the browser's own cache is not "no magazines": the
 * memory cache holds nothing yet, and Firestore raises exactly that when the device is offline (a phone out of
 * coverage), so it is reported as a failed read, and the server's answer replaces it when it arrives.
 */
export function issuesPart(snap: {
  docs: { id: string; data(): unknown }[];
  metadata: { fromCache: boolean };
}): CloudMagazines {
  if (snap.metadata.fromCache && snap.docs.length === 0)
    return { error: "Could not reach BrickBudget. Check the connection and try again." };
  return {
    issues: readCloudIssues(snap.docs.map((d) => ({ id: d.id, data: d.data() }))),
    error: null,
  };
}

/** Listens to the account's magazines and new-issue list, read-only. */
export function watchCloudMagazines(
  uid: string,
  onChange: (part: CloudMagazines) => void
): () => void {
  const store = cloudDb();
  const failed = (err: unknown) => onChange({ error: cloudFailureText(err) });
  // Metadata changes too: the empty answer from the cache and the server's own answer can hold the same documents.
  const stopIssues = onSnapshot(
    collection(store, 'users', uid, 'magazines'),
    { includeMetadataChanges: true },
    (snap) => onChange(issuesPart(snap)),
    failed
  );
  const stopNews = onSnapshot(
    doc(store, 'users', uid, 'meta', 'magazines'),
    (snap) => onChange({ newIds: cloudNewIds(snap.data() ?? null) }),
    failed
  );
  return () => {
    stopIssues();
    stopNews();
  };
}
