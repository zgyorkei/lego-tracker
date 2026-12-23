import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { getDb, getFirebaseAuth, signOutClearingOfflineCopy } from '../lib/firebase';
import { clearPriceHistoryCache } from '../lib/priceHistoryCache';
import type { AuthUser, SessionProvider } from './types';

/** The app's view of a Firebase user. */
export function toAuthUser(user: User | null): AuthUser | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    // For the Google provider, providerData's uid is the Google account id.
    googleSub: user.providerData.find((p) => p.providerId === 'google.com')?.uid ?? null,
  };
}

/** Sign-in through Firebase Authentication with Google. */
export const firebaseSession: SessionProvider = {
  subscribe: (listener) => onAuthStateChanged(getFirebaseAuth(), (u) => listener(toAuthUser(u))),

  signIn: async () => {
    await signInWithPopup(getFirebaseAuth(), new GoogleAuthProvider());
  },

  // Clear the local set cache on the way out. 'cachedSets' holds the signed-in
  // user's real sets (including what they paid), and Demo Mode on the login
  // screen seeds itself from that same key -- so without this, the next person
  // to use this browser profile sees the previous user's collection pre-login.
  // Firestore's offline copy on disk (the website's) goes too, once its edits
  // are sent (src/lib/offlineCopy.ts). So does the chart's copy of the price
  // history rows (src/lib/priceHistoryCache.ts): the account's own data, which
  // the next person on this browser has no business finding.
  signOut: async () => {
    try {
      localStorage.removeItem('cachedSets');
    } catch {
      // Storage can be unavailable (private mode, blocked cookies); sign out anyway.
    }
    await clearPriceHistoryCache();
    await signOutClearingOfflineCopy(() => getFirebaseAuth().signOut());
  },

  // The rules (access/allowlist in firestore.rules) are what keep a refused
  // account out of the data; this only lets the app say so instead of showing
  // permission errors. It reads the user's own settings doc, which every
  // allowed account may read (missing or not), so it needs no rule of its own.
  // Anything but a refusal (offline, say) counts as allowed: the rules still
  // decide.
  hasAccess: async (user) => {
    try {
      await getDoc(doc(getDb(), 'userSettings', user.uid));
      return true;
    } catch (err) {
      return (err as { code?: string } | null)?.code !== 'permission-denied';
    }
  },
};
