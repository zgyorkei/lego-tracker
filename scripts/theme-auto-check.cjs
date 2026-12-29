// LT.THEME-AUTO: checks that sets get their LEGO theme by themselves, in a phone-sized viewport and a
// PC-sized window, in the installed Edge. It mounts the real SetCard and the real useThemeBackfill hook
// (scripts/theme-auto-harness.tsx) over a fake account that keeps the sets in localStorage; the lookup
// routes are answered by this script (never the live shops), and no Firebase or anybody's data is involved:
//   - a set added earlier with no theme is filed under the theme the theme-only route names, by one write
//     of { theme } alone, a few seconds after the page opens;
//   - a set the user filed under a theme of their own is never asked about and never written;
//   - a set no source names a theme for stays without one, is asked once, and is not asked again after a
//     reload (the record kept on the device);
//   - a newly added set is filed under the theme its details lookup finds, with no backfill read for it.
//
//   PORT=3145 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/theme-auto-check.cjs [baseUrl]                                       (default http://localhost:3145)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped. Takes about a minute. Not in CI.
const path = require('path');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3145').replace(/\/+$/, '');
const url = `${base}/scripts/theme-auto-harness.html`;

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const updates = (page) => page.evaluate(() => window.__fake.updates.slice());

async function open(browser, viewport, extra, offsite, lookups) {
  const context = await browser.newContext({ viewport, ...extra });
  const here = new URL(base).host;
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host === here && u.pathname.startsWith('/api/lego/')) {
      const number = decodeURIComponent(u.pathname.slice('/api/lego/'.length));
      const themeOnly = u.searchParams.get('themeOnly') === 'true';
      lookups.push(`${number}${themeOnly ? ' themeOnly' : ''}`);
      if (themeOnly) {
        if (number === '21348') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '{"theme":"Ideas"}' });
        }
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: '{"error":"No theme was found for set."}',
        });
      }
      // The details lookup of a newly added set (the card's own, with the theme the shop page names).
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          name: 'Millennium Falcon',
          image: null,
          priceHuf: 249990,
          url: null,
          theme: 'Star Wars',
          isTemporary: false,
          releaseDate: null,
        }),
      });
    }
    if (u.host === here && u.pathname.startsWith('/api/')) {
      return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    }
    if (u.host === here || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    offsite.push(u.origin + u.pathname);
    return route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => {
    if (!/WebSocket/i.test(e.message)) errors.push(e.message);
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Rivendell' }).waitFor({ timeout: 30000 });
  return { context, page, errors };
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];

  for (const [label, viewport, extra] of [
    ['pc', { width: 1300, height: 900 }, {}],
    ['phone', { width: 390, height: 844 }, { deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ]) {
    const lookups = [];
    const { context, page, errors } = await open(browser, viewport, extra, offsite, lookups);
    const chip = (name) => page.getByRole('button', { name, exact: true });

    check(`${label}: before the backfill two sets show no theme and one shows its own`,
      (await chip('No theme yet, set one').count()) === 2 && (await chip('Theme My shelf, change').count()) === 1);

    // The first read starts a few seconds after the page opens, the next one 5 s later.
    await chip('Theme Ideas, change').waitFor({ timeout: 30000 }).catch(() => {});
    check(`${label}: a set with no theme is filed under the theme the route names`, (await chip('Theme Ideas, change').count()) === 1);
    const until = Date.now() + 30000;
    while (!lookups.includes('99999 themeOnly') && Date.now() < until) await page.waitForTimeout(500);
    check(`${label}: it asks once per set without a theme, and never for the one with the user's own`,
      same(lookups.filter((l) => l.endsWith('themeOnly')), ['21348 themeOnly', '99999 themeOnly']), lookups.join(', '));
    check(`${label}: a set no source names a theme for stays without one`, (await chip('No theme yet, set one').count()) === 1);
    check(`${label}: the user's own theme is kept`, (await chip('Theme My shelf, change').count()) === 1);
    const written = await updates(page);
    check(`${label}: one write of the theme alone, for the set that was found`,
      same(written, [{ id: 'set-a', updates: { theme: 'Ideas' } }]), JSON.stringify(written));

    // A newly added set: the card's own details lookup carries the theme, no backfill read for it.
    await page.getByRole('button', { name: 'Add set 75192' }).click();
    await chip('Theme Star Wars, change').waitFor({ timeout: 20000 }).catch(() => {});
    check(`${label}: a newly added set is filed under its theme`, (await chip('Theme Star Wars, change').count()) === 1);
    check(`${label}: its details lookup read it, not the backfill`,
      lookups.includes('75192') && !lookups.includes('75192 themeOnly'), lookups.join(', '));
    const added = (await updates(page)).filter((u) => u.id === 'set-new');
    check(`${label}: the new set's write carries the theme`, added.length === 1 && added[0].updates.theme === 'Star Wars');

    // Reload: what was kept is shown, and the set no source knew is not asked again.
    lookups.length = 0;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Rivendell' }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(8000);
    check(`${label}: after a reload the themes are still there`,
      (await chip('Theme Ideas, change').count()) === 1 && (await chip('Theme Star Wars, change').count()) === 1);
    check(`${label}: after a reload nothing is asked again (the 7-day record, the themes found)`,
      same(lookups.filter((l) => l.endsWith('themeOnly')), []), lookups.join(', '));
    check(`${label}: no page error`, errors.length === 0, errors.join(' | '));
    await context.close();
  }

  check('nothing left the dev server', offsite.length === 0, offsite.join(', '));
  await browser.close();
  console.log(failed === 0 ? 'ALL PASS' : `${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
