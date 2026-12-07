// @ts-check
// Brick Tracker's price refresh as a desktop-kit local service (leased: it runs
// on the machine that holds lego-tracker's lease, the mini PC when the laptop
// is off). Added once per machine, from this checkout:
//
//   npm --prefix service ci
//   desktop-kit-service services add C:\git_personal\lego-tracker\service\prices.mjs --on
//   desktop-kit-service origins add <the website's https origin>
//
// Firestore is found as lt-backup finds it (service/firestoreTarget.ts), the
// first of two ways:
//
//   1. Two environment variables you set on this PC. They work on any lease
//      setting, solo included, so a PC on lease solo needs only these:
//        BRICK_TRACKER_FIRESTORE_KEY_FILE   the absolute path of a service account
//                                           key's JSON file (a path, not the key
//                                           itself), kept outside every repository;
//                                           the project is the key's own project_id
//        BRICK_TRACKER_FIRESTORE_DATABASE   the named database's id (not a secret),
//                                           the website's VITE_FIREBASE_DATABASE_ID
//   2. The shared lease's entry for the app, set up once:
//        desktop-kit-service lease firestore
//        desktop-kit-service lease app add lego-tracker <the service account key> --project <id> [--database <id>]
//
// A lease entry's project and database win over the variables' (the key file
// variable's key still signs in). With neither route the service says Firestore
// is not set up, naming both, and refreshes nothing. The service account is the
// one this service reads and writes the account's sets with
// (service/pricesService.ts); the key is read only when it signs in and kept
// nowhere.
//
// The host imports this file with plain node; the app's TypeScript (the price
// routes' code in lib/, the pure parts in src/lib/) loads through tsx.

import { tsImport } from 'tsx/esm/api';

/** @type {import('desktop-kit/service').ServiceDefinition} */
const service = {
  name: 'lt-prices',
  app: 'lego-tracker',
  kind: 'leased',
  description: 'Brick Tracker: the 04:00 price refresh and Refresh now, with the local browser',
  async start(ctx) {
    /** @type {typeof import('./pricesService.ts')} */
    const { startPrices } = await tsImport('./pricesService.ts', import.meta.url);
    return startPrices(ctx);
  },
};

export default service;
