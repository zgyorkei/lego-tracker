// @ts-check
// Brick Tracker's set lookup, price and teaching routes as a desktop-kit local
// service (local: it runs on every PC where it is switched on, lease or not,
// because the Chrome app on that PC asks it). Added once per machine, from
// this checkout:
//
//   npm --prefix service ci
//   desktop-kit-service services add C:\git_personal\lego-tracker\service\lookup.mjs --on
//   desktop-kit-service origins add <the website's https origin>
//
// Teaching a shop asks Gemini with the GEMINI_API_KEY environment variable,
// which the user sets on the PC (a user variable, before the service starts);
// without it the Chrome app shows a short note instead of the Teach button.
// It needs no Firestore: the page writes what it reads (service/lookupService.ts).
// The host imports this file with plain node; the app's TypeScript (the routes
// in lib/server-api.ts) loads through tsx.

import { tsImport } from 'tsx/esm/api';

/** @type {import('desktop-kit/service').ServiceDefinition} */
const service = {
  name: 'lt-lookup',
  app: 'lego-tracker',
  kind: 'local',
  description:
    'Brick Tracker: set lookup, images, prices and teaching a shop for the Chrome app, with the local browser',
  async start(ctx) {
    /** @type {typeof import('./lookupService.ts')} */
    const { startLookup } = await tsImport('./lookupService.ts', import.meta.url);
    return startLookup(ctx);
  },
};

export default service;
