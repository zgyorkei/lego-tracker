import { startServiceWorker } from 'pwa-kit/sw';
import config from '../pwa.config';

// Updates take over at once, as the old worker did: the app has one screen and
// keeps its sets in the store, so a reload loses nothing.
// Notifications (LT.MAGAZINES.MAKE): the page shows a new magazine's notice through this worker
// (src/lib/systemNotice.ts, data.url '/?open=magazines'), and pwa-kit's click handler opens or focuses
// the app on that address. Nothing subscribes to push, so no push ever arrives.
startServiceWorker(config, {
  update: 'auto',
  notifications: { title: config.name, icon: '/icons/icon-192.png' },
});
