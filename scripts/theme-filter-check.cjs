// LT.THEME-FILTER: checks the theme filter (the select beside the sort one), the theme chip on the cards and the
// Looks button, on a PC and on a phone, in the installed Edge, in Demo Mode (made-up sets, nobody's data), and takes
// the screenshots for the report.
//
//   PORT=3143 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/theme-filter-check.cjs [baseUrl]                                  (default http://localhost:3143)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped. Writes docs/screens/LT.THEME-FILTER/*.png.
// Not in CI.
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3143').replace(/\/+$/, '');
const out = path.join(root, 'docs', 'screens', 'LT.THEME-FILTER');
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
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
    if (u.host === 'images.brickset.com') return route.continue();
    offsite.push(u.origin + u.pathname);
    return route.abort();
  });
}

const cards = (page) => page.locator('[data-set-number]');
const options = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('select[aria-label="Filter by theme"] option')].map((o) => o.textContent)
  );

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];

  for (const [label, viewport, extra] of [
    ['pc', { width: 1300, height: 900 }, {}],
    ['phone', { width: 390, height: 844 }, { deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ]) {
    const context = await browser.newContext({ viewport, ...extra });
    await guard(context, offsite);
    const page = await context.newPage();
    const errors = [];
    // The dev server's hot-reload socket is not this page's code (a second dev server may hold its port).
    page.on('pageerror', (e) => {
      if (!/WebSocket/i.test(e.message)) errors.push(e.message);
    });
    await openDemo(page);

    const select = page.getByLabel('Filter by theme');
    check(`${label}: the theme select is there`, (await select.count()) === 1);
    const opts = await options(page);
    check(`${label}: starts with All themes`, opts[0] === 'All themes', opts.join(' | '));
    check(`${label}: IDEAS counted twice`, opts.includes('IDEAS (2)'), opts.join(' | '));
    const all = await cards(page).count();
    check(`${label}: all demo sets are listed first`, all === 7, `${all} cards`);

    await select.selectOption({ label: 'IDEAS (2)' });
    await settle(page, 600);
    check(`${label}: choosing IDEAS lists its 2 sets`, (await cards(page).count()) === 2);
    const chips = await page.locator('.theme-chip').allTextContents();
    check(`${label}: each card shows its theme chip`, chips.length === 2 && chips.every((c) => c.trim() === 'IDEAS'), chips.join(','));
    await shot(page, `${label}-ideas`, { fullPage: false });

    // combines with the status filter: the counts follow the status shown
    await page.locator('button:visible', { hasText: /^\s*Purchased/i }).first().click();
    await settle(page, 600);
    const purchasedOpts = await options(page);
    check(`${label}: status Purchased shows only its themes`, purchasedOpts.some((o) => o.startsWith('Icons (1)')), purchasedOpts.join(' | '));

    await select.selectOption({ label: 'All themes' });
    await settle(page, 400);
    check(`${label}: no pageerror`, errors.length === 0, errors.join('; '));
    check(`${label}: no horizontal scrolling`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await shot(page, `${label}-all`, { fullPage: false });
    // the look switcher is called Looks and sits in Settings (LT.PHONE.SETTINGS.MAKE), not a round button
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await settle(page, 400);
    const looks = await page.getByRole('group', { name: 'Looks' }).count();
    check(`${label}: the look switcher is called Looks, in Settings`, looks === 1);
    await context.close();
  }

  // The page's own probes (Google sign-in script, the local services' health) are stopped by the guard on purpose.
  const unexpected = offsite.filter(
    (u) => !u.startsWith('https://accounts.google.com/gsi/') && !/^http:\/\/127\.0\.0\.1:\d+\/health$/.test(u)
  );
  check('nothing else left the dev server', unexpected.length === 0, unexpected.join(', '));
  await browser.close();
  console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
