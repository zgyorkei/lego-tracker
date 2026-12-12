// LT.MAGAZINES.MAKE: checks the Magazines view in the installed Edge, in Demo Mode (made-up issues, nobody's data),
// and takes the screenshots for the step's page.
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

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];

  // The PC-sized website.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  await guard(ctx, offsite);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openDemo(page);

  const segment = page.getByRole('button', { name: 'Magazines', exact: true });
  check('the Magazines segment sits beside All / Planned / Purchased', await segment.isVisible());
  const segRow = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => ['All', 'Planned', 'Purchased', 'Magazines'].includes(x.textContent.trim()));
    return { n: b.length, sameParent: b.every((x) => x.parentElement === b[0].parentElement) };
  });
  check('the four segments share one control', segRow.n === 4 && segRow.sameParent, JSON.stringify(segRow));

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
  check('on the new issues', (await page.getByRole('button', { name: 'New 2', exact: true }).getAttribute('aria-pressed')) === 'true');
  check('2 cards, marked New', (await view.locator('article').count()) === 2, await view.locator('article').count());
  check('the bell is gone once they are seen', (await page.getByRole('button', { name: /^Notifications/ }).count()) === 0);
  check('the set sort is hidden in the view', (await page.getByLabel('Sort sets by').count()) === 0);

  await page.getByRole('button', { name: /^All \d+$/ }).click();
  await settle(page, 300);
  check('all 6 demo issues', (await view.locator('article').count()) === 6);
  await shot(page, '2-pc-view', { fullPage: true });

  // Read-only: BrickBudget's marks, no control on a card, and Open in BrickBudget at the address the setting gives.
  check('no control on any card', (await view.locator('article button').count()) === 0);
  const sw = view.locator('article[aria-label="LEGO Star Wars Comic 33/2026"]');
  check('a wanted issue shows Wanted', (await sw.getByText('Wanted', { exact: true }).count()) === 1);
  const sp = view.locator('article[aria-label="LEGO Spider-Man 22/2026"]');
  check('a bought issue shows its copies', (await sp.getByText('Bought x2').count()) === 1);
  const wantedTotal = await view.locator('div.border-lego-yellow').first().innerText();
  check('the Wanted total', /Wanted\s*1\s*on BrickBudget/i.test(wantedTotal), wantedTotal.replace(/\s+/g, ' '));
  const boughtTotal = await view.locator('div.border-green-500').first().innerText();
  check('the Bought total counts issues and copies', /1 issue\s*2 copies, booked in BrickBudget/i.test(boughtTotal), boughtTotal.replace(/\s+/g, ' '));
  const open = sw.getByRole('link', { name: /Open in BrickBudget/ });
  const href = await open.getAttribute('href').catch(() => null);
  check('Open in BrickBudget links the issue', href === BUDGET + '/?magazine=9100033', href);
  check('it opens in a new tab', (await open.getAttribute('target')) === '_blank');
  await view.locator('div.grid').last().screenshot({ path: path.join(out, '3-pc-cards.png') });

  await page.getByRole('button', { name: 'Star Wars', exact: true }).click();
  check('a series chip shows its issues', (await view.locator('article').count()) === 1);
  await page.getByRole('button', { name: 'Bought 1', exact: true }).click();
  check('the Bought chip', (await view.locator('article').count()) === 1);

  await page.getByRole('button', { name: 'All', exact: true }).click();
  await settle(page, 300);
  check('All brings the sets back', (await view.count()) === 0 && (await page.locator('[data-set-number]').count()) > 0);
  check('no page errors on the PC', errors.length === 0, errors.join(' | '));

  // The phone.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await guard(phone, offsite);
  const p = await phone.newPage();
  const perrors = [];
  p.on('pageerror', (e) => perrors.push(e.message));
  await openDemo(p);
  await p.getByRole('button', { name: 'Magazines', exact: true }).click();
  await settle(p);
  const pv = p.locator('section[aria-label="Magazines"]');
  check('the phone shows the view', await pv.isVisible());
  const fit = await p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  check('nothing wider than the phone', fit.scroll <= 390 && fit.width <= 390, JSON.stringify(fit));
  const cols = await pv.locator('article').evaluateAll((a) => new Set(a.slice(0, 4).map((x) => Math.round(x.getBoundingClientRect().left))).size);
  check('two cards a row on the phone', cols === 2, cols);
  const seg = await p.getByRole('button', { name: 'Magazines', exact: true }).boundingBox();
  check('the segment fits the phone', seg && seg.x >= 0 && seg.x + seg.width <= 390, JSON.stringify(seg));
  const chipRow = await p.getByRole('group', { name: 'Show magazines' }).evaluate((g) => ({ h: g.getBoundingClientRect().height, scroll: g.scrollWidth > g.clientWidth }));
  check('the chips are one sideways row on the phone', chipRow.h < 50 && chipRow.scroll, JSON.stringify(chipRow));
  const stats = await pv.locator('div.border-lego-yellow, div.border-green-500').evaluateAll((d) => d.slice(0, 2).map((x) => Math.round(x.getBoundingClientRect().top)));
  check('the two totals side by side on the phone', stats.length === 2 && stats[0] === stats[1], JSON.stringify(stats));
  await shot(p, '4-phone-view', { fullPage: false });
  await pv.locator('div.grid').last().scrollIntoViewIfNeeded();
  await shot(p, '5-phone-cards', { fullPage: false });
  const sticking = await pv.locator('article').evaluateAll((cards) =>
    cards.flatMap((card) => {
      const box = card.getBoundingClientRect();
      return [...card.querySelectorAll('button, a, span')]
        .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > box.right - 2 || r.left < box.left + 2); })
        .map((el) => card.getAttribute('aria-label') + ': ' + el.textContent.trim());
    })
  );
  check('no card control sticks out of its card on the phone', sticking.length === 0, sticking.join(' | '));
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
