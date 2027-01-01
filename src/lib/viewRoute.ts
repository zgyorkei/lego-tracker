/**
 * The addresses of the app's views (LT.PHONE.SETTINGS.MAKE, the user's answer 10: "an address, so Back returns to the
 * sets ... make the rest have an address as well"). The sets list is `/`; Magazines, Deals and Settings are
 * `/magazines`, `/deals` and `/settings`. Routing is still hand-rolled (src/main.tsx has no router library): the page
 * keeps `view` as state in App and this module only turns it into an address and back, with the History API.
 * `/registry/:id` is another entry point (main.tsx) and never reaches App, so it is not a view here.
 * The server has the single-page fallback (server.ts `*`, vercel.json `/(.*)`), so each address loads the app.
 * LT.SCANNER.MAKE: the Scanner is `/scanner`, a phone's view only; `shownView` turns it into the sets anywhere else.
 */
export type AppView = 'sets' | 'magazines' | 'deals' | 'settings' | 'scanner';

const PATH_OF: Record<AppView, string> = {
  sets: '/',
  magazines: '/magazines',
  deals: '/deals',
  settings: '/settings',
  scanner: '/scanner',
};

/** The view an address shows; anything that is no view's address is the sets list. */
export function viewFromPath(pathname: string): AppView {
  const clean = pathname.replace(/\/+$/, '');
  for (const view of ['magazines', 'deals', 'settings', 'scanner'] as const) {
    if (clean === PATH_OF[view]) return view;
  }
  return 'sets';
}

/**
 * The view the page shows for the one it was asked for (LT.SCANNER.MAKE, the user: "it should only be available in the
 * pwa of lego tracker"): the Scanner only on a phone or a tablet (`isPhoneDevice`, by the device, never the width), so
 * a PC that opens `/scanner` (a link, a typed address) gets the sets list.
 */
export function shownView(view: AppView, phone: boolean): AppView {
  return view === 'scanner' && !phone ? 'sets' : view;
}

/** The address of a view, keeping the query and hash the page already has (a `?utm=` stays). */
export function addressOfView(view: AppView, search = '', hash = ''): string {
  return PATH_OF[view] + search + hash;
}
