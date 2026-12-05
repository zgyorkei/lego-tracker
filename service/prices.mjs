// @ts-check
// Brick Tracker's price refresh as a desktop-kit local service (leased: it runs
// on the machine that holds lego-tracker's lease, the mini PC when the laptop
// is off). Added once per machine, from this checkout:
//
//   npm --prefix service ci
//   desktop-kit-service services add C:\git_personal\lego-tracker\service\prices.mjs --on
//   desktop-kit-service lease firestore
//   desktop-kit-service lease app add lego-tracker <the service account key> --project <id>
//   desktop-kit-service origins add <the website's https origin>
//
// The lease's service account is also the one this service reads and writes
// the account's sets with (service/pricesService.ts); on a solo or no lease it has
// no Firestore and says so.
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
