// LT.MAGAZINES.MAKE: checks the Magazines view (design D: a view of its own from the header's Magazines button, a shelf
// per series, a spine per issue, the issue panel under its shelf) in the installed Edge, in Demo Mode (made-up issues,
// nobody's data), and takes the screenshots for the step's page.
//
//   PORT=3141 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com
//     VITE_BRICKBUDGET_URL=https://brickbudget.example.test npx tsx server.ts                   (one terminal)
//   node scripts/magazines-check.cjs [baseUrl]                                                   (default http://localhost:3141)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe.
// Every request off the dev server is stopped and listed: none may go to the magazine shop, and Demo Mode never asks
// the local service. Writes docs/screens/LT.MAGAZINES.MAKE/*.png and report.json.
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3141').replace(/\/+$/, '');
// The dev server runs with this made-up VITE_BRICKBUDGET_URL, so the links show.
const BUDGET = 'https://brickbudget.example.test';
const out = path.join(root, 'docs', 'screens', 'LT.MAGAZINES.MAKE');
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
// The header is sticky, so scrollIntoView would put the element under it: scroll it to just below the header.
const scrollBelowHeader = (locator) =>
  locator.evaluate((el) => {
    const header = document.querySelector('header');
    const below = header ? header.getBoundingClientRect().height : 0;
    window.scrollTo(0, Math.max(el.getBoundingClientRect().top + window.scrollY - below - 16, 0));
  });
// The room above a spine inside its shelf, which clips at its edge: the selected ring needs 7 px (4 px, 3 px offset).
const ringRoom = (view, id) =>
  view.locator(`[data-spine="${id}"]`).evaluate((s) => Math.round(s.getBoundingClientRect().top - s.parentElement.getBoundingClientRect().top));
// The spines whose upright label is cut (taller than the room the spine leaves it).
const clippedLabels = (view) =>
  view.locator('[data-spine]').evaluateAll((spines) =>
    spines
      .map((s) => {
        const label = Array.from(s.querySelectorAll('span')).find((x) => getComputedStyle(x).writingMode === 'vertical-rl');
        return label && label.scrollHeight > label.clientHeight + 1 ? `${s.dataset.spine}: ${label.textContent}` : null;
      })
      .filter(Boolean)
  );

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
    offsite.push(u.origin + u.pathname);
    return route.abort();
  });
}

/** The buttons of the set filter, by their text (All, Planned, Purchased, each with its count). */
const filterButtons = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main button')]
      .map((b) => b.textContent.trim())
      .filter((t) => /^(All|Planned|Purchased|Magazines)(\s*\d+)?$/.test(t))
  );

/** The shelf a detail panel follows: the data-shelf of the section just before it. */
const panelAfter = (page) =>
  page.evaluate(() => {
    const panel = document.querySelector('[data-magazine]');
    if (!panel) return null;
    const shelf = panel.previousElementSibling;
    return { id: panel.getAttribute('data-magazine'), after: shelf ? shelf.getAttribute('data-shelf') : null };
  });

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];

  // The PC-sized Chrome app.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  await guard(ctx, offsite);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => {
    if (!/WebSocket/i.test(e.message)) errors.push(e.message);
  });
  await openDemo(page);

  const button = page.locator('header').getByRole('button', { name: 'Magazines', exact: true });
  check('the header has a Magazines button', await button.isVisible());
  check('it is not pressed while the sets show', (await button.getAttribute('aria-pressed')) === 'false');
  const before = await filterButtons(page);
  check(
    'the set filter keeps its three buttons, no Magazines segment',
    before.length === 3 && before.every((t) => /^(All|Planned|Purchased)/.test(t)),
    before.join(' | ')
  );
  const headerOrder = await page.evaluate(() =>
    [...document.querySelectorAll('header button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim())
  );
  const mags = headerOrder.indexOf('Magazines');
  const dealsAt = headerOrder.findIndex((t) => /^Deals/.test(t));
  // LT.PHONE.SETTINGS.MAKE: the currency, data and Sources controls left the header for Settings
  check('the Magazines button comes right before Deals', mags >= 0 && dealsAt === mags + 1, headerOrder.join(' | '));

  // The bell: Demo Mode's two new issues.
  const bell = page.getByRole('button', { name: 'Notifications, 2 unread' });
  check('the bell counts the 2 new magazines', await bell.isVisible());
  await bell.click();
  const row = page.getByRole('button', { name: /2 new LEGO magazines/ });
  check('the bell lists them', await row.isVisible(), await row.textContent());
  await shot(page, '1-bell', { clip: { x: 640, y: 0, width: 800, height: 420 } });
  await row.click();
  await settle(page);

  const view = page.locator('section[aria-label="Magazines"]');
  check('the bell opens the Magazines view', await view.isVisible());
  check('the header button shows it pressed', (await button.getAttribute('aria-pressed')) === 'true');
  check('the set grid is gone while it shows', (await page.locator('[data-set-number]').count()) === 0);
  check('so is the set filter', (await filterButtons(page)).length === 0);
  check('the bell is gone once the new issues are seen', (await page.getByRole('button', { name: /^Notifications/ }).count()) === 0);

  const shelves = await view.locator('[data-shelf]').evaluateAll((s) => s.map((x) => x.getAttribute('data-shelf')));
  check('a shelf per series', shelves.join(',') === 'batman,marvel,starwars,spiderman,dreamzzz,jurassic', shelves.join(','));
  check('a spine per issue', (await view.locator('[data-spine]').count()) === 20, await view.locator('[data-spine]').count());
  const first = await panelAfter(page);
  check(
    'opened on the first new issue, its panel under its shelf',
    first && first.id === '9100047' && first.after === 'batman',
    JSON.stringify(first)
  );
  check('its spine is the selected one', (await view.locator('[data-spine="9100047"]').getAttribute('aria-pressed')) === 'true');
  const room = await ringRoom(view, '9100047');
  check('the shelf leaves room for the selected ring', room >= 7, room);
  check('the new issues keep their mark this visit', (await view.locator('[data-spine="9100009"]').getAttribute('aria-label')).endsWith(', new'));

  const state = (id) => view.locator(`[data-spine="${id}"]`).getAttribute('data-state');
  check('a bought issue is a green spine', (await state('9100046')) === 'got');
  check('a wanted one is yellow', (await state('9100033')) === 'want');
  check('the rest are white', (await state('9100018')) === 'none');
  check('a sold-out spine says so', (await view.locator('[data-spine="9100044"]').getAttribute('aria-label')).endsWith(', sold out'));
  const cut = await clippedLabels(view);
  check('every spine label fits its spine', cut.length === 0, cut.join(' | '));
  await shot(page, '2-pc-view', { fullPage: true });

  // Read-only: no field anywhere, only the spines and Back; Open in BrickBudget at the address the setting gives.
  check('nothing to change in the view', (await view.locator('input, select, textarea').count()) === 0);
  check('its only buttons are the spines and Back', (await view.locator('button').count()) === 21, await view.locator('button').count());
  await view.locator('[data-spine="9100033"]').click();
  await settle(page, 300);
  const sw = await panelAfter(page);
  check('a spine opens its issue under its own shelf', sw && sw.id === '9100033' && sw.after === 'starwars', JSON.stringify(sw));
  const panel = view.locator('[data-magazine="9100033"]');
  check('the panel shows Wanted', (await panel.getByText('Wanted', { exact: true }).count()) === 1);
  check('and where it is kept', (await panel.getByText("BrickBudget's wishlist", { exact: true }).count()) === 1);
  const open = panel.getByRole('link', { name: /Open in BrickBudget/ });
  const href = await open.getAttribute('href').catch(() => null);
  check('Open in BrickBudget links the issue', href === BUDGET + '/?magazine=9100033', href);
  check('it opens in a new tab', (await open.getAttribute('target')) === '_blank');
  await scrollBelowHeader(view.locator('section[data-shelf="starwars"]'));
  await settle(page, 300);
  const sBox = await view.locator('section[data-shelf="starwars"]').boundingBox();
  const pBox = await panel.boundingBox();
  await shot(page, '3-pc-detail', {
    clip: { x: Math.max(sBox.x - 12, 0), y: Math.max(sBox.y - 12, 0), width: sBox.width + 24, height: pBox.y + pBox.height - sBox.y + 24 },
  });

  await view.locator('[data-spine="9100031"]').click();
  await settle(page, 300);
  check('a bought issue shows its copies', (await view.locator('[data-magazine="9100031"]').getByText(/Bought\s*x2/).count()) === 1);
  await view.locator('[data-spine="9100031"]').click();
  await settle(page, 300);
  check('selecting it again closes the panel', (await view.locator('[data-magazine]').count()) === 0);

  await page.getByRole('button', { name: /Back to my sets/ }).click();
  await settle(page, 300);
  check('Back brings the sets and the filter back', (await view.count()) === 0 && (await page.locator('[data-set-number]').count()) > 0 && (await filterButtons(page)).length === 3);
  await button.click();
  await settle(page, 300);
  check('the header button opens the view', await view.isVisible());
  await button.click();
  await settle(page, 300);
  check('and closes it again', (await view.count()) === 0);
  check('no page errors on the PC', errors.length === 0, errors.join(' | '));

  // The phone layout.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await guard(phone, offsite);
  const p = await phone.newPage();
  const perrors = [];
  p.on('pageerror', (e) => {
    if (!/WebSocket/i.test(e.message)) perrors.push(e.message);
  });
  await openDemo(p);
  // LT.PHONE.SETTINGS.MAKE: on the phone Magazines is the fourth cell of the bottom bar, not a header button
  check('the phone header has no Magazines button', !(await p.locator('header').getByRole('button', { name: 'Magazines', exact: true }).isVisible()));
  const pButton = p.getByRole('navigation', { name: 'Sets and magazines' }).getByRole('button', { name: 'Magazines', exact: true });
  const bBox = await pButton.boundingBox();
  check('the Magazines cell fits the phone bar', bBox && bBox.x >= 0 && bBox.x + bBox.width <= 390, JSON.stringify(bBox));
  const pFilter = await filterButtons(p);
  check('the phone keeps the three filter buttons', pFilter.length === 3, pFilter.join(' | '));
  await pButton.click();
  await settle(p);
  const pv = p.locator('section[aria-label="Magazines"]');
  check('the phone shows the view', await pv.isVisible());
  const fit = await p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  check('nothing wider than the phone', fit.scroll <= 390 && fit.width <= 390, JSON.stringify(fit));
  const shelfScroll = await pv.locator('[data-shelf="batman"] [role="group"]').evaluate((g) => ({ scroll: g.scrollWidth, client: g.clientWidth, overflow: getComputedStyle(g).overflowX }));
  check('a long shelf scrolls sideways inside itself', shelfScroll.overflow === 'auto', JSON.stringify(shelfScroll));
  const pCut = await clippedLabels(pv);
  check('every spine label fits a phone spine', pCut.length === 0, pCut.join(' | '));
  const pRoom = await ringRoom(pv, '9100022');
  check('a phone shelf leaves room for the selected ring', pRoom >= 7, pRoom);
  await shot(p, '4-phone-view', { fullPage: false });
  await pv.locator('[data-spine="9100022"]').click();
  await settle(p, 300);
  const pp = pv.locator('[data-magazine="9100022"]');
  const stack = await pp.evaluate((el) => {
    const [cover, text] = el.children;
    return { coverBottom: Math.round(cover.getBoundingClientRect().bottom), textTop: Math.round(text.getBoundingClientRect().top), right: Math.round(el.getBoundingClientRect().right) };
  });
  check('the phone stacks the cover above the details', stack.textTop >= stack.coverBottom, JSON.stringify(stack));
  check('the panel fits the phone', stack.right <= 390, stack.right);
  await scrollBelowHeader(pv.locator('section[data-shelf="spiderman"]'));
  await settle(p, 300);
  await shot(p, '5-phone-detail', { fullPage: false });
  check('no page errors on the phone', perrors.length === 0, perrors.join(' | '));

  check('nothing read from the magazine shop', !offsite.some((u) => /blue-ocean/i.test(u)), offsite.filter((u) => /blue-ocean/i.test(u)).join(' '));
  // (the sign-in screen's tray hook asks the service's /health before Demo Mode starts; that is not the magazines)
  check('Demo Mode never asks bt-magazines', !offsite.some((u) => u.includes('/services/bt-magazines')));

  await browser.close();
  const failed = checks.filter((c) => !c.ok).length;
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ base, at: new Date().toISOString(), checks, offsite: [...new Set(offsite)] }, null, 2));
  console.log(`${checks.length - failed}/${checks.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
