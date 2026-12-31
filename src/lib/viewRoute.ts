/**
 * The addresses of the app's views (LT.PHONE.SETTINGS.MAKE, the user's answer 10: "an address, so Back returns to the
 * sets ... make the rest have an address as well"). The sets list is `/`; Magazines, Deals and Settings are
 * `/magazines`, `/deals` and `/settings`. Routing is still hand-rolled (src/main.tsx has no router library): the page
 * keeps `view` as state in App and this module only turns it into an address and back, with the History API.
 * `/registry/:id` is another entry point (main.tsx) and never reaches App, so it is not a view here.
 * The server has the single-page fallback (server.ts `*`, vercel.json `/(.*)`), so each address loads the app.
 */
export type AppView = 'sets' | 'magazines' | 'deals' | 'settings';

const PATH_OF: Record<AppView, string> = {
  sets: '/',
  magazines: '/magazines',
  deals: '/deals',
  settings: '/settings',
};

/** The view an address shows; anything that is no view's address is the sets list. */
export function viewFromPath(pathname: string): AppView {
  const clean = pathname.replace(/\/+$/, '');
  for (const view of ['magazines', 'deals', 'settings'] as const) {
    if (clean === PATH_OF[view]) return view;
  }
  return 'sets';
}

/** The address of a view, keeping the query and hash the page already has (a `?utm=` stays). */
export function addressOfView(view: AppView, search = '', hash = ''): string {
  return PATH_OF[view] + search + hash;
}
