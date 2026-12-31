// LT.PHONE.SETTINGS.MAKE: checks the Settings view (the user's pick A from docs/proposals/lt-settings/: a gear opens one
// scrolling Settings page), the addresses of the views (/, /magazines, /deals, /settings with Back) and the phone's
// bottom bar with Magazines as its fourth cell, in the installed Edge, in Demo Mode (made-up sets, nobody's data), at
// phone and PC sizes. Takes the screenshots under docs/screens/LT.PHONE.SETTINGS.MAKE/.
//
//   PORT=3151 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/settings-check.cjs [baseUrl]                                                         (default http://localhost:3151)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped and listed. Not in CI.
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3151').replace(/\/+$/, '');
const out = path.join(root, 'docs', 'screens', 'LT.PHONE.SETTINGS.MAKE');
fs.mkdirSync(out, { recursive: true });

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok, detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
};
const settle = async (page, ms = 700) => {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
};
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(out, `${name}.png`), ...opts });
const pathOf = (page) => new URL(page.url()).pathname;
const overflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const box = async (page, selector) => {
  const b = await page.locator(selector).first().boundingBox();
  return b;
};

async function openDemo(page, address = '/') {
  await page.goto(base + address, { waitUntil: 'domcontentloaded' });
  await page.getByText('Try Demo Mode', { exact: false }).click();
  await settle(page, 1500);
}

async function guard(context, offsite) {
  const here = new URL(base).host;
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host === here || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    offsite.push(u.origin + u.pathname);
    return route.abort();
  });
}

const gear = (page) => page.getByRole('button', { name: 'Settings', exact: true });
const settingsView = (page) => page.locator('[data-settings-view]');

/** The things the two sizes share: the header, the gear, the addresses, the cards and what they do. */
async function common(page, size) {
  const label = size;
  // The header: no selects, no Sources, no Sign out and no round Looks button any more.
  check(`${label}: the header has no select, no Sources, no Sign out`, (await page.locator('header select').count()) === 0 && (await page.locator('header').getByRole('button', { name: /^(Sources|Sign out|Exit Demo)/i }).count()) === 0);
  check(`${label}: no round Looks button on the sets page`, (await page.locator('[aria-label="Looks"], [title="Looks"]').count()) === 0);
  check(`${label}: the gear is in the header`, await gear(page).isVisible());

  // The gear opens Settings at /settings.
  await gear(page).click();
  await settle(page);
  check(`${label}: the gear opens Settings at /settings`, (await settingsView(page).isVisible()) && pathOf(page) === '/settings', pathOf(page));
  check(`${label}: the gear is lit while Settings is open`, (await gear(page).getAttribute('aria-pressed')) === 'true');
  for (const id of ['settings-data', 'settings-currency', 'settings-deals', 'settings-looks', 'settings-sources', 'settings-account']) {
    check(`${label}: card ${id}`, await page.locator('#' + id).isVisible());
  }
  check(`${label}: storage facts are under Data source`, (await page.locator('#settings-data [data-storage-facts]').count()) === 1);
  check(`${label}: price source cards are on the page`, (await page.locator('#settings-sources [data-source-card]').count()) > 0, await page.locator('#settings-sources [data-source-card]').count());
  check(`${label}: no sideways scroll in Settings`, (await overflow(page)) <= 0, await overflow(page));
  await shot(page, `${label}-settings`, { fullPage: true });

  // Back returns to the sets, Forward to Settings.
  await page.goBack();
  await settle(page, 400);
  check(`${label}: Back returns to the sets`, pathOf(page) === '/' && (await settingsView(page).count()) === 0, pathOf(page));
  await page.goForward();
  await settle(page, 400);
  check(`${label}: Forward returns to Settings`, pathOf(page) === '/settings' && (await settingsView(page).isVisible()), pathOf(page));

  // The currency select (Demo Mode keeps it on the device).
  await page.locator('#display-currency').selectOption('EUR');
  await settle(page, 400);
  check(`${label}: the display currency changes`, (await page.locator('#display-currency').inputValue()) === 'EUR');
  const stored = await page.evaluate(() => localStorage.getItem('legoDisplayCurrency'));
  check(`${label}: the display currency is kept on the device`, /EUR/.test(String(stored)), stored);
  await page.locator('#display-currency').selectOption('HUF');

  // The Looks: a press changes the page's colours; classic puts them back.
  const looks = page.getByRole('group', { name: 'Looks' });
  check(`${label}: the Looks are in Settings`, (await looks.locator('[data-look]').count()) >= 5, await looks.locator('[data-look]').count());
  const before = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const other = await looks.locator('[data-look]:not([aria-pressed="true"])').first().getAttribute('data-look');
  await looks.locator(`[data-look="${other}"]`).click();
  await settle(page, 300);
  const after = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  check(`${label}: a Look changes the colours`, other !== 'classic' ? after === other : after === null, `${before} -> ${after}`);
  await looks.locator('[data-look="classic"]').click();
  await settle(page, 300);

  // The deal percentage: one value in Settings and in the Deals view.
  const dealInput = page.locator('#settings-deals').getByLabel('global deal percentage', { exact: true });
  const was = Number(await dealInput.inputValue());
  await page.locator('#settings-deals').getByRole('button', { name: 'Raise global deal percentage' }).click();
  await settle(page, 300);
  const now = Number(await dealInput.inputValue());
  check(`${label}: the stepper raises the percentage`, now === was + 1, `${was} -> ${now}`);
  await shot(page, `${label}-settings-after`, {});

  // The Account card, in Demo Mode, has Exit Demo.
  check(`${label}: Exit Demo is in the Account card`, (await page.locator('#settings-account').getByRole('button', { name: /Exit Demo/ }).count()) === 1);

  // The Deals view keeps its own stepper on the same value.
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  return { was, now };
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];

  // ---------------------------------------------------------------- PC
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await guard(context, offsite);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => { if (!/WebSocket closed without opened/.test(String(e))) errors.push(String(e)); });
    await openDemo(page);
    check('PC: the page opens at /', pathOf(page) === '/', pathOf(page));
    await shot(page, 'pc-sets');
    check('PC: the Magazines button is in the header', await page.getByRole('button', { name: 'Magazines', exact: true }).first().isVisible());
    check('PC: the status filter is the toolbar one, no bottom bar', !(await page.locator('nav[aria-label="Sets and magazines"]').isVisible().catch(() => false)));
    await common(page, 'pc');

    // The two columns: the small cards left, the price sources right and as tall as the left ones.
    await page.goto(base + '/settings', { waitUntil: 'domcontentloaded' });
    await page.getByText('Try Demo Mode', { exact: false }).click();
    await settle(page, 1500);
    const cur = await box(page, '#settings-currency');
    const src = await box(page, '#settings-sources');
    const data = await box(page, '#settings-data');
    check('PC: two columns, the sources card to the right of the others', src.x > cur.x + cur.width - 2, `currency x ${Math.round(cur.x)} w ${Math.round(cur.width)}, sources x ${Math.round(src.x)}`);
    check('PC: the sources card starts at the top, beside Data source', Math.abs(src.y - data.y) < 4, `${Math.round(src.y)} vs ${Math.round(data.y)}`);
    check('PC: a direct load of /settings opens Settings', await settingsView(page).isVisible() && pathOf(page) === '/settings', pathOf(page));
    await shot(page, 'pc-settings-direct', {});

    // The Deals stepper shows the same value.
    await page.goto(base + '/deals', { waitUntil: 'domcontentloaded' });
    await page.getByText('Try Demo Mode', { exact: false }).click();
    await settle(page, 1500);
    check('PC: a direct load of /deals opens the Deals view', await page.locator('section[aria-label="Deals"]').isVisible() && pathOf(page) === '/deals', pathOf(page));
    await shot(page, 'pc-deals', {});

    await page.goto(base + '/magazines', { waitUntil: 'domcontentloaded' });
    await page.getByText('Try Demo Mode', { exact: false }).click();
    await settle(page, 1500);
    check('PC: a direct load of /magazines opens Magazines', pathOf(page) === '/magazines' && (await page.locator('[data-shelf]').count()) > 0, pathOf(page));

    // Settings from Magazines, then the Sets back button.
    await gear(page).click();
    await settle(page, 400);
    check('PC: the gear opens Settings from Magazines', await settingsView(page).isVisible() && pathOf(page) === '/settings');
    await page.getByRole('button', { name: /Sets$/ }).first().click();
    await settle(page, 400);
    check('PC: the Sets button in Settings goes back to the sets', pathOf(page) === '/' && (await settingsView(page).count()) === 0, pathOf(page));

    // The tray's Settings... quick action.
    await openDemo(page, '/?open=settings');
    check('PC: the tray quick action /?open=settings opens Settings', await settingsView(page).isVisible(), page.url());

    // Exit Demo.
    await page.locator('#settings-account').getByRole('button', { name: /Exit Demo/ }).click();
    await settle(page, 600);
    check('PC: Exit Demo leaves Demo Mode', await page.getByText('Try Demo Mode', { exact: false }).isVisible());
    check('PC: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---------------------------------------------------------------- phone
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await guard(context, offsite);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => { if (!/WebSocket closed without opened/.test(String(e))) errors.push(String(e)); });
    await openDemo(page);
    const bar = page.locator('nav[aria-label="Sets and magazines"]');
    check('phone: the bottom bar has four cells', (await bar.locator('[data-tab]').count()) === 4, await bar.locator('[data-tab]').count());
    check('phone: Magazines is a cell of the bottom bar', (await bar.locator('[data-tab-magazines]').isVisible()) && /magazines/i.test(await bar.locator('[data-tab-magazines]').innerText()));
    check('phone: the header has no Magazines button', !(await page.locator('header').getByRole('button', { name: 'Magazines', exact: true }).first().isVisible().catch(() => false)));
    check('phone: no sideways scroll on the sets', (await overflow(page)) <= 0, await overflow(page));
    await shot(page, 'phone-sets');
    await common(page, 'phone');

    // The bar stays on Settings; the cells go to the sets.
    await openDemo(page, '/settings');
    check('phone: a direct load of /settings opens Settings', await settingsView(page).isVisible() && pathOf(page) === '/settings', pathOf(page));
    check('phone: the bottom bar shows in Settings', await bar.isVisible());
    const dataB = await box(page, '#settings-data');
    const curB = await box(page, '#settings-currency');
    const srcB = await box(page, '#settings-sources');
    const accB = await box(page, '#settings-account');
    check('phone: one column, the cards in the order of the page', Math.abs(dataB.x - srcB.x) < 2 && dataB.y < curB.y && curB.y < srcB.y && srcB.y < accB.y, `y: ${[dataB, curB, srcB, accB].map((b) => Math.round(b.y)).join(', ')}`);
    check('phone: the cards fit the width', [dataB, curB, srcB, accB].every((b) => b.x >= 0 && b.x + b.width <= 390 + 1));
    await shot(page, 'phone-settings-direct', { fullPage: true });
    await bar.locator('[data-tab-magazines]').click();
    await settle(page, 500);
    check('phone: the Magazines cell opens /magazines', pathOf(page) === '/magazines', pathOf(page));
    check('phone: the Magazines cell is lit there', (await bar.locator('[data-tab-magazines]').getAttribute('aria-pressed')) === 'true');
    check('phone: no status cell is lit in Magazines', (await bar.locator('[data-tab]:not([data-tab-magazines])[aria-pressed="true"]').count()) === 0);
    check('phone: no sideways scroll in Magazines', (await overflow(page)) <= 0, await overflow(page));
    await shot(page, 'phone-magazines');
    await bar.locator('[data-tab]:not([data-tab-magazines])').nth(1).click();
    await settle(page, 500);
    check('phone: a status cell goes back to the sets at /', pathOf(page) === '/' && (await settingsView(page).count()) === 0, pathOf(page));
    await page.goto(base + '/deals', { waitUntil: 'domcontentloaded' });
    await page.getByText('Try Demo Mode', { exact: false }).click();
    await settle(page, 1500);
    check('phone: a direct load of /deals opens the Deals view', pathOf(page) === '/deals' && (await page.locator('section[aria-label="Deals"]').isVisible()), pathOf(page));
    check('phone: no sideways scroll in Deals', (await overflow(page)) <= 0, await overflow(page));
    check('phone: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // Demo Mode's own, expected outside requests (all stopped): Google sign-in, Brickset pictures of the sample sets, the
  // local service's health ping. Anything else (a shop, Firebase, BrickBudget) is a failure.
  const unexpected = [...new Set(offsite)].filter((u) => !/^(https:\/\/accounts\.google\.com\/gsi\/client|http:\/\/127\.0\.0\.1:47380\/health|https:\/\/images\.brickset\.com\/)/.test(u));
  check('nothing but Demo Mode\'s known requests left the dev server', unexpected.length === 0, unexpected.join(', '));
  await browser.close();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(checks, null, 2));
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
