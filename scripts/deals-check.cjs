// LT.DEALS: checks the Deals view (the red Deals button, the global stepper, the flags and chips, the theme select,
// "Close, not yet", the purchased savings and the phone's bottom bar), on a PC and on a phone, in the installed Edge,
// in Demo Mode (made-up sets, nobody's data), and takes the screenshots for the report.
//
//   PORT=3143 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/deals-check.cjs [baseUrl]                                         (default http://localhost:3143)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped. Writes docs/screens/LT.DEALS/*.png and, for
// the order, docs/screens/LT.DEALS.PRICE-ORDER/*.png. Not in CI.
//
// LT.DEALS.PRICE-ORDER: the deals come lowest price first, the rest ascending, and the grid reads row by row, left to
// right. The expected order is `dealLists` over the demo sets, run in the page itself (the dev server serves the
// source modules), so it is the app's own rule and not a copy of it here.
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3143').replace(/\/+$/, '');
const out = path.join(root, 'docs', 'screens', 'LT.DEALS');
const outOrder = path.join(root, 'docs', 'screens', 'LT.DEALS.PRICE-ORDER');
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(outOrder, { recursive: true });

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

const flags = (page) => page.locator('.deal-flag');
const noScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

// The deals the app's own rule gives for the demo sets at the default percentage: ids and deal prices, in order.
const expectedDeals = (page) =>
  page.evaluate(async () => {
    const deals = await import('/src/lib/deals.ts');
    const demo = await import('/src/demoData.ts');
    const types = await import('/src/types.ts');
    return deals
      .dealLists(demo.DEMO_SETS, types.DEFAULT_PRICE_SOURCES, deals.DEFAULT_DEAL_THRESHOLD)
      .deals.map((d) => ({ id: d.set.id, priceHuf: d.priceHuf }));
  });

// Where each deal card sits on the page, in the DOM's order.
const cardBoxes = (page) =>
  page.locator('[data-deal-set]').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: el.getAttribute('data-deal-set'),
        top: Math.round(r.top + window.scrollY),
        left: Math.round(r.left + window.scrollX),
      };
    })
  );

// The order checks: the cards stand in the price order (`wantIds`), reading them row by row and left to right (top,
// then left) gives that same order, and they stand in `columns` columns (fewer when there are fewer cards).
async function checkOrder(page, label, what, wantIds, columns) {
  const boxes = await cardBoxes(page);
  const dom = boxes.map((b) => b.id);
  const reading = [...boxes].sort((a, b) => a.top - b.top || a.left - b.left).map((b) => b.id);
  check(`${label}: ${what}: the cards are in the price order`, dom.join(',') === wantIds.join(','), `page ${dom.join(',')}, rule ${wantIds.join(',')}`);
  check(`${label}: ${what}: reading row by row, left to right, gives the same order`, reading.join(',') === dom.join(','), `reading ${reading.join(',')}, page ${dom.join(',')}`);
  const lefts = new Set(boxes.map((b) => b.left));
  check(`${label}: ${what}: ${columns} column(s)`, lefts.size === Math.min(columns, boxes.length), `${lefts.size} left edge(s)`);
  if (boxes.length > 0) {
    const first = boxes[0];
    check(`${label}: ${what}: the lowest price is top left`, boxes.every((b) => b.top >= first.top && b.left >= first.left), `${first.top}/${first.left}`);
  }
}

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
    page.on('pageerror', (e) => {
      if (!/WebSocket/i.test(e.message)) errors.push(e.message);
    });
    await openDemo(page);

    // The sets list: the own percentage shows as a violet chip on its card, the header button counts the deals.
    const own = await page.locator('.deal-chip-own').allTextContents();
    check(`${label}: the set with its own percentage carries the violet chip`, own.length === 1 && /Own 10%/.test(own[0]), own.join(','));
    const button = page.getByRole('button', { name: /^Deals, \d+ now$/ });
    check(`${label}: the Deals button is in the header`, (await button.count()) === 1);
    check(`${label}: it counts 4 demo deals`, (await button.getAttribute('aria-label')) === 'Deals, 4 now', await button.getAttribute('aria-label'));
    check(`${label}: header fits without scrolling`, await noScroll(page));

    await button.click();
    await settle(page, 700);
    check(`${label}: the Deals view opens`, (await page.getByRole('region', { name: 'Deals' }).count()) === 1);
    check(`${label}: 4 cards with red flags`, (await flags(page).count()) === 4, `${await flags(page).count()} flags`);
    const chips = await page.locator('.deal-chip').allTextContents();
    check(`${label}: every deal card shows its deal chip`, chips.length === 4 && chips.filter((c) => /Global 20%/.test(c)).length === 3, chips.join(' | '));
    check(`${label}: the count line`, (await page.getByText(/4 of 6 planned, best -31\.1%/).count()) === 1);
    check(`${label}: Close, not yet`, (await page.getByText('Close, not yet').count()) === 1);
    check(`${label}: purchased savings`, (await page.getByText(/Purchased: saved/).count()) === 1);
    check(`${label}: no horizontal scrolling`, await noScroll(page));

    // LT.DEALS.PRICE-ORDER: the lowest price first, the rest ascending, reading row by row.
    const columns = label === 'pc' ? 2 : 1;
    const rule = await expectedDeals(page);
    const ruleIds = rule.map((d) => d.id);
    const prices = rule.map((d) => d.priceHuf);
    check(`${label}: the rule gives 4 deals at 3 or more different prices, ascending`, rule.length === 4 && new Set(prices).size >= 3 && prices.join(',') === [...prices].sort((a, b) => a - b).join(','), prices.join(','));
    check(`${label}: the grid holds the cards (not CSS columns)`, (await page.locator('[data-deals-grid]').evaluate((el) => getComputedStyle(el).display)) === 'grid');
    await checkOrder(page, label, 'the deals', ruleIds, columns);
    await shot(page, `${label}-deals`, { fullPage: label === 'pc' });
    await page.screenshot({ path: path.join(outOrder, `${label}-deals-order.png`), fullPage: true });

    // The global stepper: typing 30 leaves Barad-dur (31%) and the set with its own 10%.
    const input = page.getByRole('textbox', { name: 'global deal percentage' });
    await input.fill('30');
    await input.blur();
    await settle(page, 500);
    check(`${label}: at 30% two deals are left`, (await flags(page).count()) === 2, `${await flags(page).count()} flags`);
    // The two that are left keep the price order (the rule's order with the others taken out).
    const left30 = (await cardBoxes(page)).map((b) => b.id);
    await checkOrder(page, label, 'at 30%', ruleIds.filter((id) => left30.includes(id)), columns);
    await page.getByRole('button', { name: 'Lower global deal percentage' }).click();
    await settle(page, 300);
    check(`${label}: minus lowers it by one`, (await input.inputValue()) === '29', await input.inputValue());
    await input.fill('20');
    await input.blur();
    await settle(page, 500);

    // The theme select narrows the deals.
    const select = page.getByLabel('Filter deals by theme');
    await select.selectOption({ label: 'IDEAS (2)' });
    await settle(page, 500);
    check(`${label}: IDEAS shows its 2 deals`, (await flags(page).count()) === 2, `${await flags(page).count()} flags`);
    const ideas = (await cardBoxes(page)).map((b) => b.id);
    await checkOrder(page, label, 'IDEAS', ruleIds.filter((id) => ideas.includes(id)), columns);
    await shot(page, `${label}-deals-ideas`, { fullPage: false });
    await select.selectOption({ value: '' });
    await settle(page, 400);

    if (label === 'phone') {
      const bar = page.getByRole('navigation', { name: 'Sets and magazines' });
      check('phone: the bottom bar stays in the Deals view', await bar.isVisible());
      const lit = await bar.locator('button[aria-pressed="true"]').count();
      check('phone: no cell is lit in the Deals view', lit === 0, `${lit} lit`);
      await bar.getByRole('button', { name: /Planned/i }).click();
      await settle(page, 600);
      check('phone: a tap goes back to the sets', (await page.getByRole('region', { name: 'Deals' }).count()) === 0);
    } else {
      await page.getByRole('button', { name: 'Sets', exact: true }).click();
      await settle(page, 500);
      check('pc: Sets goes back', (await page.getByRole('region', { name: 'Deals' }).count()) === 0);
    }
    check(`${label}: no pageerror`, errors.length === 0, errors.join('; '));
    await context.close();
  }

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
