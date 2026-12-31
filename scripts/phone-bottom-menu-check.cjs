// LT.PHONE.BOTTOM-MENU: checks the All / Planned / Purchased filter as a bar at the foot of the window on a phone
// (below 768 px, like SmakMal's tab bar) and as the toolbar's segmented control from 768 px up, in the installed Edge,
// in Demo Mode (made-up sets, nobody's data), and takes the two screenshots (phone, PC) for the report.
//
//   PORT=3142 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/phone-bottom-menu-check.cjs [baseUrl]                              (default http://localhost:3142)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped. Writes docs/screens/LT.PHONE.BOTTOM-MENU/*.png
// and report.json. Not in CI.
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3142').replace(/\/+$/, '');
const out = path.join(root, 'docs', 'screens', 'LT.PHONE.BOTTOM-MENU');
fs.mkdirSync(out, { recursive: true });

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok, detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
};
const settle = async (page, ms = 800) => {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
};
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(out, `${name}.png`), ...opts });

async function openDemo(page) {
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Try Demo Mode', { exact: false }).click();
  await settle(page, 1500);
}

async function guard(context, offsite) {
  const here = new URL(base).host;
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host === here || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    // Demo Mode's set pictures (public Brickset image URLs, no account data), so the screenshots show cards, not blanks
    if (u.host === 'images.brickset.com') return route.continue();
    offsite.push(u.origin + u.pathname);
    return route.abort();
  });
}

const visible = (page, selector) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return getComputedStyle(el).display !== 'none' && r.width > 0 && r.height > 0;
  }, selector);

/** The set cards on the page, with the status each shows (a purchased card shows what was paid, a planned one a price). */
const cardCount = (page) => page.locator('[data-set-number]').count();

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];

  // ---- the phone: 390 x 844 ----
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await guard(phone, offsite);
  const p = await phone.newPage();
  const perrors = [];
  p.on('pageerror', (e) => {
    if (!/WebSocket/i.test(e.message)) perrors.push(e.message);
  });
  await openDemo(p);

  const bar = p.locator('nav[data-status-filter="bar"]');
  // LT.PHONE.SETTINGS.MAKE: Magazines is the bar's fourth cell (the user: bottom bar), so the bar is 4 cells now.
  check('the phone shows the bottom bar', await bar.isVisible());
  check('the toolbar switch is hidden on the phone', !(await visible(p, '[data-status-filter="switch"]')));
  const box = await bar.boundingBox();
  check('the bar is fixed to the foot of the window', box && Math.round(box.y + box.height) === 844, JSON.stringify(box));
  check('and spans its full width', box && box.x === 0 && Math.round(box.width) === 390, JSON.stringify(box));
  const labels = await bar.locator('button').evaluateAll((bs) => bs.map((b) => b.textContent.trim()));
  check('four cells: All, Planned, Purchased, Magazines', labels.join('|') === 'All|Planned|Purchased|Magazines', labels.join('|'));
  const cells = await bar.locator('button').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().height));
  check('each cell is at least 44 px tall', cells.every((h) => h >= 44), cells.join(','));
  check('each cell has an icon over its word', (await bar.locator('button svg').count()) === 4);
  const pressed = () => bar.locator('button[aria-pressed="true"]').evaluateAll((bs) => bs.map((b) => b.textContent.trim()));
  check('All is active at the start', (await pressed()).join('|') === 'All', (await pressed()).join('|'));

  const all = await cardCount(p);
  check('Demo Mode has sets to filter', all > 2, all);
  await shot(p, 'phone-all');

  await bar.getByRole('button', { name: 'Planned' }).click();
  await settle(p, 400);
  const planned = await cardCount(p);
  check('Planned is the active cell', (await pressed()).join('|') === 'Planned', (await pressed()).join('|'));
  check('Planned shows fewer sets than All', planned > 0 && planned < all, `${planned} of ${all}`);
  await shot(p, 'phone-planned');

  await bar.getByRole('button', { name: 'Purchased' }).click();
  await settle(p, 400);
  const bought = await cardCount(p);
  check('Purchased is the active cell', (await pressed()).join('|') === 'Purchased', (await pressed()).join('|'));
  check('Purchased and Planned together are All', bought > 0 && bought + planned === all, `${bought} + ${planned} = ${all}`);

  await bar.getByRole('button', { name: 'All' }).click();
  await settle(p, 400);
  check('All brings every set back', (await cardCount(p)) === all, await cardCount(p));

  // the page keeps clear of the bar: scrolled to the end, the last card's foot is above the bar's top
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settle(p, 400);
  const clear = await p.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-set-number]')];
    const last = cards[cards.length - 1].getBoundingClientRect();
    const barTop = document.querySelector('nav[data-status-filter="bar"]').getBoundingClientRect().top;
    return { lastBottom: Math.round(last.bottom), barTop: Math.round(barTop) };
  });
  check('scrolled to the end, the last card is clear of the bar', clear.lastBottom <= clear.barTop, JSON.stringify(clear));
  const fab = await p.getByRole('button', { name: 'Add New Set' }).boundingBox();
  check('the Add New Set button sits above the bar', fab && fab.y + fab.height <= box.y, JSON.stringify(fab));
  const fit = await p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  check('nothing wider than the phone', fit.scroll <= 390, JSON.stringify(fit));
  await p.evaluate(() => window.scrollTo(0, 0));
  check('no page errors on the phone', perrors.length === 0, perrors.join(' | '));

  // ---- the boundary: 767 px is still the phone, 768 px is the desktop layout ----
  const edge = async (width) => {
    const c = await browser.newContext({ viewport: { width, height: 900 } });
    await guard(c, offsite);
    const pg = await c.newPage();
    await openDemo(pg);
    const r = { bar: await visible(pg, '[data-status-filter="bar"]'), sw: await visible(pg, '[data-status-filter="switch"]') };
    await c.close();
    return r;
  };
  const w767 = await edge(767);
  check('at 767 px the bar shows and the switch does not', w767.bar && !w767.sw, JSON.stringify(w767));
  const w768 = await edge(768);
  check('at 768 px the switch shows and the bar does not', !w768.bar && w768.sw, JSON.stringify(w768));

  // ---- the PC-sized window (the desktop layout, the Chrome app): 1440 x 960 ----
  const pc = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  await guard(pc, offsite);
  const d = await pc.newPage();
  const derrors = [];
  d.on('pageerror', (e) => {
    if (!/WebSocket/i.test(e.message)) derrors.push(e.message);
  });
  await openDemo(d);
  check('the PC shows no bottom bar', !(await visible(d, '[data-status-filter="bar"]')));
  check('the PC keeps the toolbar switch', await visible(d, '[data-status-filter="switch"]'));
  const dLabels = await d.locator('[data-status-filter="switch"] button').evaluateAll((bs) => bs.map((b) => b.textContent.trim()));
  check('with its three buttons', dLabels.join('|') === 'All|Planned|Purchased', dLabels.join('|'));
  const dMain = await d.evaluate(() => getComputedStyle(document.querySelector('main')).paddingBottom);
  check('the PC page keeps its own bottom padding (no room reserved for the bar)', dMain === '32px', dMain);
  await d.locator('[data-status-filter="switch"]').getByRole('button', { name: 'Planned' }).click();
  await settle(d, 400);
  const dPlanned = await cardCount(d);
  check('the PC switch still filters', dPlanned > 0 && dPlanned < all, `${dPlanned} of ${all}`);
  await d.locator('[data-status-filter="switch"]').getByRole('button', { name: 'All' }).click();
  await settle(d, 400);
  await shot(d, 'pc-all');
  check('no page errors on the PC', derrors.length === 0, derrors.join(' | '));

  // (the sign-in screen's Google script and the tray hook's /health on the local service are stopped, nothing else asks)
  const stray = [...new Set(offsite)].filter((u) => !/accounts\.google\.com\/gsi\/client$|127\.0\.0\.1:\d+\/health$/.test(u));
  check('nothing else left the dev server', stray.length === 0, stray.join(' '));

  await browser.close();
  const failed = checks.filter((c) => !c.ok).length;
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ base, at: new Date().toISOString(), checks, offsite: [...new Set(offsite)] }, null, 2));
  console.log(`${checks.length - failed}/${checks.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
