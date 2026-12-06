import { usesFirebase, type FirebaseWebConfig } from '../../lib/appConfig';
import { desktopConfig } from './platform';

/**
 * Which Firebase project this copy of the app talks to, or null when none is
 * configured (on the website main.tsx then shows how to set one up instead of
 * the app).
 *
 * A host that hands the page a bridge config (desktopConfig, see platform.ts;
 * no host does since the Electron app was retired, CHROME.RETIRE) decides
 * first. Website: VITE_FIREBASE_* at build time, else the gitignored
 * firebase-applet-config.json. Nothing falls back to anybody else's project.
 */
function resolveFirebaseConfig(): FirebaseWebConfig | null {
  if (desktopConfig) return usesFirebase(desktopConfig) ? desktopConfig.firebase : null;

  if (import.meta.env.VITE_FIREBASE_API_KEY) {
    return {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
      firestoreDatabaseId: import.meta.env.VITE_FIREBASE_DATABASE_ID || '(default)',
    };
  }

  // A glob rather than an import, so a build without the file still compiles.
  const files = import.meta.glob<{ default: FirebaseWebConfig }>(
    '../../firebase-applet-config.json',
    { eager: true }
  );
  const file = files['../../firebase-applet-config.json']?.default;
  if (file?.apiKey && file.projectId)
    return { ...file, firestoreDatabaseId: file.firestoreDatabaseId || '(default)' };

  return null;
}

export const firebaseConfig = resolveFirebaseConfig();
