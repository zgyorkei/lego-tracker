// Firestore's offline copy (desktop-kit sync plan 3.3 and 4.2): where the
// page keeps it, and what happens to it at sign-out. Pure, so the specs can
// drive it with fakes; src/lib/firebase.ts wires it to the SDK.

export type OfflineCache = 'persistent' | 'memory';

/**
 * The website and the phone keep Firestore's copy on disk (IndexedDB, shared
 * by the tabs), so a set read or edited offline survives a reload and the
 * edit is sent when the device is online again. The desktop's page stays on
 * memory: its own local copy is its offline store (src/data/firestoreSync.ts,
 * lib/data/store.ts), and a second, persistent queue of Firestore writes
 * beside its push queue would send an edit twice.
 */
export const offlineCacheFor = (desktopApp: boolean): OfflineCache =>
  desktopApp ? 'memory' : 'persistent';

/** The SDK functions the sign-out step uses (firebase/firestore's own). */
export interface OfflineCopyApi<Db> {
  waitForPendingWrites(db: Db): Promise<void>;
  terminate(db: Db): Promise<void>;
  clearIndexedDbPersistence(db: Db): Promise<void>;
}

export type OfflineCopyOutcome = 'cleared' | 'kept-unsent' | 'clear-failed';

/** How long sign-out waits for Firestore to confirm the edits it still has. */
export const PENDING_WAIT_MS = 3000;

/**
 * Signs out, then removes the offline copy from this browser, so the next
 * person on the machine finds none of the previous user's sets on disk
 * (the same reason sign-out clears localStorage `cachedSets`).
 *
 * Edits Firestore has not confirmed yet are never thrown away: the copy is
 * kept when they are still waiting after `waitMs` (offline, say), and the
 * SDK sends them the next time that account signs in here. Sign-out itself
 * always happens. `onTerminated` runs once the instance is shut, whether or
 * not the clear worked, so the caller opens a fresh one next time.
 */
export async function signOutAndClearOfflineCopy<Db>(
  api: OfflineCopyApi<Db>,
  db: Db,
  signOut: () => Promise<void>,
  { waitMs = PENDING_WAIT_MS, onTerminated }: { waitMs?: number; onTerminated?: () => void } = {}
): Promise<OfflineCopyOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sent = await Promise.race([
    api.waitForPendingWrites(db).then(
      () => true,
      () => false
    ),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), waitMs);
    }),
  ]);
  clearTimeout(timer);

  await signOut();
  if (!sent) return 'kept-unsent';

  try {
    await api.terminate(db);
  } catch (err) {
    console.warn('Could not shut Firestore down to clear its offline copy', err);
    return 'clear-failed';
  } finally {
    onTerminated?.();
  }
  try {
    await api.clearIndexedDbPersistence(db);
    return 'cleared';
  } catch (err) {
    // Another tab still has the copy open (failed-precondition): it stays
    // until the last tab signs out.
    console.warn('Could not clear the Firestore offline copy', err);
    return 'clear-failed';
  }
}
