// @ts-check
// Brick Tracker's daily backup of the account's Firestore data as a
// desktop-kit local service (local: every PC where it is on keeps its own
// copy, as every desktop app did). Added once per machine, from this checkout:
//
//   npm ci
//   desktop-kit-service services add C:\git_personal\lego-tracker\service\backup.mjs --on
//
// The key it reads the account's data with (service/backupService.ts) is a
// service account's, and comes from an environment variable you set on this PC:
// BRICK_TRACKER_FIRESTORE_KEY_FILE, the absolute path of the key's JSON file
// (a path, not the key itself: setx cuts a value at 1024 characters). Keep the
// file outside every repository. The service reads it only when it signs in
// and keeps it nowhere; the project is the key's own project_id. Only when the
// variable is not set does it use the shared lease's key file, set up once:
//
//   desktop-kit-service lease firestore
//   desktop-kit-service lease app add lego-tracker <the service account key> --project <id>
//
// With neither it has no Firestore and says so. The account is
// BRICK_TRACKER_UID when it is set on this PC, else the one the Chrome app
// named to the lt-prices service. The backups go to BRICK_TRACKER_BACKUP_DIR
// when it is set (an absolute path outside any repository), else into the
// service's own folder in the profile.
//
// The host imports this file with plain node; the app's TypeScript loads
// through tsx.

import { tsImport } from 'tsx/esm/api';

/** @type {import('desktop-kit/service').ServiceDefinition} */
const service = {
  name: 'lt-backup',
  app: 'lego-tracker',
  kind: 'local',
  description: 'Brick Tracker: a daily backup of your Firestore data on this PC, the newest 7 kept',
  async start(ctx) {
    /** @type {typeof import('./backupService.ts')} */
    const { startBackup } = await tsImport('./backupService.ts', import.meta.url);
    return startBackup(ctx);
  },
};

export default service;
