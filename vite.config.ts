import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';
import { pwa } from 'pwa-kit/vite';
import { defineConfig, loadEnv, type PluginOption } from 'vite';
import pwaConfig from './pwa.config';
import { commitFromEnv } from './lib/buildInfo';
import { CLIENT_ENV_PREFIXES, ENV_NAMES, readEnv } from './lib/envSettings';

/**
 * The commit a build is made from: the host's own (Vercel, GitHub Actions), else the
 * checkout's HEAD, else 'unknown'. Shown on the page (src/lib/build.ts) so a deployed
 * copy can be checked against origin/main.
 */
function buildCommit(): string {
  const fromEnv = commitFromEnv(process.env);
  if (fromEnv) return fromEnv;
  try {
    return (
      execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: __dirname,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || 'unknown'
    );
  } catch {
    return 'unknown';
  }
}

/**
 * Stops a website build that has nowhere to keep sets: it would deploy fine
 * and then fail for every visitor. A website needs a Firebase project, or a
 * Google client id to read a PC's copy through Google Drive (its two
 * server-only secrets are set where the API runs, not here). CI only checks
 * that the code builds, so it sets ALLOW_MISSING_FIREBASE_CONFIG=1.
 */
function checkFirebaseConfig(mode: string) {
  const env = loadEnv(mode, __dirname, CLIENT_ENV_PREFIXES);
  if (env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID) return;
  if (existsSync(path.join(__dirname, 'firebase-applet-config.json'))) return;
  if (/\.apps\.googleusercontent\.com$/.test(readEnv(env, ENV_NAMES.googleClientId) ?? '')) return;
  const message =
    'Nowhere to keep sets: set the VITE_FIREBASE_* variables or add firebase-applet-config.json ' +
    `(Firebase), or ${ENV_NAMES.googleClientId.join(' or ')} (a PC's copy through Google Drive; see ` +
    '.env.example).';
  if (process.env.ALLOW_MISSING_FIREBASE_CONFIG === '1') {
    console.warn(`warning: ${message}`);
    return;
  }
  throw new Error(message);
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build') checkFirebaseConfig(mode);
  // NOTE: GEMINI_API_KEY is intentionally NOT exposed to the client bundle.
  // It is a billable secret and must only be used server-side (see server.ts / api/index.ts).
  return {
    // Only these prefixes reach the page: VITE_* and the client id's other name.
    envPrefix: CLIENT_ENV_PREFIXES,
    // Which commit this bundle is (a dev server is 'dev'); see src/lib/build.ts.
    define: {
      __BUILD_COMMIT__: JSON.stringify(command === 'build' ? buildCommit() : 'dev'),
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
    // The PWA (manifest, head tags, precaching worker) is built from pwa.config.ts.
    plugins: [
      react(),
      tailwindcss(),
      // Cast: the linked kit carries its own copy of Vite's types.
      pwa({ config: pwaConfig, worker: path.resolve(__dirname, 'src/sw.ts') }) as PluginOption,
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          // The app previously shipped as one ~878 kB chunk. These are the
          // heavyweight, rarely-changing dependencies, so splitting them out
          // lets the browser cache them across app deploys.
          manualChunks: {
            firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore'],
            charts: ['recharts'],
            motion: ['motion/react'],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
