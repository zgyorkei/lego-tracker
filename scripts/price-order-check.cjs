// LT.PRICE-ORDER: checks that a set card lists the sources with a price first and the ones with none behind
// them, in one small "No price" tile, in a phone-sized viewport and a PC-sized window, in the installed Edge:
//   - harness (scripts/price-order-harness.tsx, the real SetCard over ten sources and a "refresh" the check can
//     land): priced tiles first in the order of the source list (never sorted by price), no full N/A tile, the
//     "No price" tile last, small, with every name fully readable; a price arriving moves its source forward,
//     one going away slides it back, every price gone leaves only the small tile; the deal colouring and the
//     "Mark as purchased" action of a priced tile stay; a refresh landing while the tiles are being scrolled
//     does not reorder or move them until the scroller has been still;
//   - Demo Mode (the real App, made-up sets): the same order on the sets list and on the Deals view.
//
//   PORT=3147 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/price-order-check.cjs [baseUrl]                                     (default http://localhost:3147)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped. Writes docs/screens/LT.PRICE-ORDER/*.png.
// Not in CI (the page under scripts/ is outside tsconfig).
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3147').replace(/\/+$/, '');
const url = `${base}/scripts/price-order-harness.html`;
const out = path.join(root, 'docs', 'screens', 'LT.PRICE-ORDER');
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(out, `${name}.png`), ...opts });
const settle = async (page, ms = 800) => {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
};

// What the n-th price scroller of the page shows: its children in order (a priced tile's source id, or GROUP for
// the "No price" tile), the tiles' and the group's boxes, and whether any name is cut off.
const read = (page, n) =>
  page.evaluate((n) => {
    const scroller = document.querySelectorAll('div.snap-x')[n];
    if (!scroller) return null;
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const group = scroller.querySelector('[data-no-price-group]');
    return {
      scroller: box(scroller),
      scrollLeft: scroller.scrollLeft,
      scrollWidth: scroller.scrollWidth,
      clientWidth: scroller.clientWidth,
      order: [...scroller.children].map((c) =>
        c.hasAttribute('data-priced-source') ? c.getAttribute('data-priced-source') : c.hasAttribute('data-no-price-group') ? 'GROUP' : '?'
      ),
      priced: [...scroller.querySelectorAll('[data-priced-source]')].map((el) => ({
        id: el.getAttribute('data-priced-source'),
        ...box(el),
        green: el.className.includes('bg-green-500'),
      })),
      group: group && {
        ...box(group),
        label: group.getAttribute('aria-label'),
        names: [...group.querySelectorAll('li')].map((li) => ({
          text: li.textContent,
          title: li.getAttribute('title'),
          cut: li.scrollWidth > li.clientWidth + 1,
          inside: li.getBoundingClientRect().right <= group.getBoundingClientRect().right + 0.5 && li.getBoundingClientRect().left >= group.getBoundingClientRect().left - 0.5,
        })),
      },
      text: scroller.innerText,
    };
  }, n);

const PRICED = ['amazon', 'tesco', 'arukereso', 'jatekshop', 'legoshop'];
const FIRST_UNPRICED = ['BrickLink', 'kocka.hu', 'kockaaruhaz.hu', 'alza.hu', 'Brickoutlet Budapest Belvaros Webshop'];
const names = (s) => (s.group ? s.group.names.map((x) => x.text) : []);
const land = (page, expr) => page.evaluate(expr);

async function openHarness(browser, viewport, extra, offsite) {
  const context = await browser.newContext({ viewport, ...extra });
  const here = new URL(base).host;
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host === here && u.pathname.startsWith('/api/')) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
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
  await page.waitForTimeout(500);
  return { context, page, errors };
}

async function harnessChecks(browser, label, viewport, extra, offsite) {
  const { context, page, errors } = await openHarness(browser, viewport, extra, offsite);

  // 1. The first set: five priced, five without.
  let s = await read(page, 0);
  check(`${label}: priced tiles first in the source list's order, then the one "No price" tile`, same(s.order, [...PRICED, 'GROUP']), s.order.join(','));
  check(`${label}: the order is the list's, not by price (Amazon 139000 before Tesco 99990)`, s.order.indexOf('amazon') < s.order.indexOf('tesco'));
  check(`${label}: no full "N/A" tile is left`, !/N\/A/.test(s.text));
  check(`${label}: the small tile names the sources with no price, in list order`, same(names(s), FIRST_UNPRICED), names(s).join(' | '));
  check(`${label}: ... and says so for assistive tech`, s.group.label === `No price: ${FIRST_UNPRICED.join(', ')}`, s.group.label);
  check(`${label}: every name is fully readable (not cut, inside the tile, full name as the title)`, s.group.names.every((x) => !x.cut && x.inside && x.title === `${x.text}: no price`), JSON.stringify(s.group.names.filter((x) => x.cut || !x.inside)));
  check(`${label}: the small tile is small (at most 240 px, under two priced tiles)`, s.group.width <= 240.5 && s.group.width < 2 * 160, `${Math.round(s.group.width)} px`);
  const overflow = s.scrollWidth > s.clientWidth + 1;
  check(`${label}: the first tile starts at the scroller's edge and is priced`, Math.abs(s.priced[0].left - s.scroller.left) < 1);
  if (overflow) {
    const shown = Math.max(0, Math.min(s.group.right, s.scroller.right) - s.group.left);
    check(`${label}: the visible width is the priced tiles (the small tile starts after the last of them, and only its edge shows at most)`, s.group.left >= s.priced[s.priced.length - 1].right - 1 && shown < s.group.width, `group at ${Math.round(s.group.left)}, ${Math.round(shown)} of ${Math.round(s.group.width)} px shown, scroller ends ${Math.round(s.scroller.right)}`);
    check(`${label}: the Scroll right button is there to reach it`, (await page.getByRole('button', { name: 'Scroll right' }).count()) >= 1);
  } else {
    check(`${label}: the tiles fit without scrolling; the small tile is the last thing in the row`, s.group.left >= s.priced[s.priced.length - 1].right - 1);
  }
  console.log(`INFO ${label}: scroller ${Math.round(s.clientWidth)} px wide, content ${Math.round(s.scrollWidth)} px, overflow ${overflow}, priced tile widths ${s.priced.map((p) => Math.round(p.width)).join('/')}`);

  // 2. The deal colouring and "Mark as purchased" stay on a priced tile.
  check(`${label}: only Tesco's tile (33% under lego.com) is green`, same(s.priced.filter((p) => p.green).map((p) => p.id), ['tesco']), s.priced.filter((p) => p.green).map((p) => p.id).join(','));
  const buy = page.getByRole('button', { name: 'Mark as purchased at the Tesco price' }).first();
  await buy.scrollIntoViewIfNeeded();
  await buy.click();
  check(`${label}: "Mark as purchased" opens the purchase form on a priced tile`, (await page.getByRole('dialog').count()) === 1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelectorAll('div.snap-x')[0].scrollTo({ left: 0 }));
  await settle(page, 400);
  await shot(page, `${label}-1-initial`, { fullPage: true });

  // 3. The second set has no price at all: one small tile, no priced tile, no N/A.
  const none = await read(page, 1);
  check(`${label}: a set with no price at all shows only the small tile`, same(none.order, ['GROUP']) && /^no price/i.test(none.text), none.order.join(','));
  check(`${label}: ... naming all ten sources`, names(none).length === 10 && none.group.names.every((x) => !x.cut && x.inside), String(names(none).length));
  check(`${label}: ... and no N/A`, !/N\/A/.test(none.text));

  // 4. A price arrives for kocka.hu (third in the list): it joins the priced tiles in list order.
  await land(page, `window.__fake.setPrices({ ...window.__fake.firstPrices(), kocka: window.__fake.quote('kocka', 120000) })`);
  await page.waitForTimeout(400);
  s = await read(page, 0);
  check(`${label}: a price arriving moves kocka.hu forward, between Amazon and Tesco`, same(s.order, ['amazon', 'kocka', 'tesco', 'arukereso', 'jatekshop', 'legoshop', 'GROUP']), s.order.join(','));
  check(`${label}: ... and it leaves the small tile`, !names(s).includes('kocka.hu') && names(s).length === 4, names(s).join(' | '));
  // ... and one for BrickLink (first in the list) takes the first place.
  await land(page, `window.__fake.setPrices({ ...window.__fake.firstPrices(), kocka: window.__fake.quote('kocka', 120000), bricklink: window.__fake.quote('bricklink', 145000) })`);
  await page.waitForTimeout(400);
  s = await read(page, 0);
  check(`${label}: BrickLink's price arriving puts it first`, s.order[0] === 'bricklink' && same(s.order, ['bricklink', 'amazon', 'kocka', 'tesco', 'arukereso', 'jatekshop', 'legoshop', 'GROUP']), s.order.join(','));
  check(`${label}: ... and it is the tile at the scroller's left edge (the browser did not keep the old first tile on show and scroll it away)`, s.scrollLeft === 0 && s.priced[0].id === 'bricklink' && Math.abs(s.priced[0].left - s.scroller.left) < 1, `scrollLeft ${Math.round(s.scrollLeft)}, first tile ${s.priced[0].id} at ${Math.round(s.priced[0].left - s.scroller.left)} px`);
  await shot(page, `${label}-2-arrived`, { fullPage: true });

  // 5. Amazon's price goes away (a refresh found none): it slides back behind the priced tiles.
  await land(page, `(() => { const p = { ...window.__fake.firstPrices(), kocka: window.__fake.quote('kocka', 120000), bricklink: window.__fake.quote('bricklink', 145000) }; delete p.amazon; window.__fake.setPrices(p); })()`);
  await page.waitForTimeout(400);
  s = await read(page, 0);
  check(`${label}: a price going away slides Amazon back into the small tile`, same(s.order, ['bricklink', 'kocka', 'tesco', 'arukereso', 'jatekshop', 'legoshop', 'GROUP']) && names(s).includes('Amazon EU'), `${s.order.join(',')} / ${names(s).join(' | ')}`);
  check(`${label}: ... in list order inside it (Amazon EU before kockaaruhaz.hu)`, names(s).indexOf('Amazon EU') < names(s).indexOf('kockaaruhaz.hu'));
  await shot(page, `${label}-3-gone`, { fullPage: true });

  // 6. Every price gone: only the small tile.
  await land(page, `window.__fake.setPrices({ exchangeRate: 400, error: false })`);
  await page.waitForTimeout(400);
  s = await read(page, 0);
  check(`${label}: with every price gone only the small tile is left, no N/A`, same(s.order, ['GROUP']) && !/N\/A/.test(s.text), s.order.join(','));
  await shot(page, `${label}-4-all-unpriced`, { fullPage: true });

  // 7. A refresh landing while the user scrolls the tiles (the real Scroll right button, a smooth scroll) changes
  // nothing under them; the new order shows once the scroller has been still.
  await land(page, `window.__fake.setPrices(window.__fake.firstPrices())`);
  await page.waitForTimeout(500);
  s = await read(page, 0);
  check(`${label}: prices coming back after none: the first priced tile is at the scroller's left edge`, s.scrollLeft === 0 && s.order[0] === PRICED[0] && Math.abs(s.priced[0].left - s.scroller.left) < 1, `scrollLeft ${Math.round(s.scrollLeft)}, order ${s.order.join(',')}`);
  if (s.scrollWidth > s.clientWidth + 130) {
    // A recorder in the page (scroll events, when the tiles were rearranged), then the user's own scroll.
    await page.evaluate(() => {
      const el = document.querySelectorAll('div.snap-x')[0];
      const t0 = performance.now();
      const rec = { t0, lastScroll: t0, events: [] };
      el.addEventListener('scroll', () => {
        rec.lastScroll = performance.now();
        rec.events.push({ at: Math.round(rec.lastScroll - t0), what: 'scroll', scrollLeft: Math.round(el.scrollLeft) });
      });
      const first = () => el.children[0].getAttribute('data-priced-source') || 'GROUP';
      new MutationObserver(() => rec.events.push({ at: Math.round(performance.now() - t0), what: 'children', first: first() })).observe(el, { childList: true });
      window.__po = rec;
    });
    await page.getByRole('button', { name: 'Scroll right' }).first().click();
    // Everything after the click is timed inside the page (no round trip between the landing and the samples): a
    // refresh lands while the smooth scroll runs, then the order, the scroll position and where Tesco's tile is
    // on the screen are sampled every 40 ms together with the time since the last scroll event.
    const run = await page.evaluate(async () => {
      const el = document.querySelectorAll('div.snap-x')[0];
      const rec = window.__po;
      const orderNow = () =>
        [...el.children].map((c) =>
          c.hasAttribute('data-priced-source') ? c.getAttribute('data-priced-source') : c.hasAttribute('data-no-price-group') ? 'GROUP' : '?'
        );
      const tescoAt = () => {
        const tile = el.querySelector('[data-priced-source="tesco"]');
        return tile ? Math.round((tile.getBoundingClientRect().left - el.getBoundingClientRect().left) * 10) / 10 : null;
      };
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await sleep(60);
      const orderBefore = orderNow();
      const scrollBefore = el.scrollLeft;
      const landed = performance.now();
      // a refresh lands now: BrickLink (first in the list) gets a price
      window.__fake.setPrices({ ...window.__fake.firstPrices(), bricklink: window.__fake.quote('bricklink', 140000) });
      const samples = [];
      for (let i = 0; i < 28; i += 1) {
        await sleep(40);
        samples.push({
          t: Math.round(performance.now() - landed),
          sinceScroll: Math.round(performance.now() - rec.lastScroll),
          order: orderNow(),
          scrollLeft: Math.round(el.scrollLeft),
          tesco: tescoAt(),
        });
      }
      return { orderBefore, scrollBefore, samples, events: rec.events, landedAt: Math.round(landed - rec.t0) };
    });
    // The hold: from the refresh landing until the first sample with the new order, the tiles stay as they were (the
    // new price waits behind the others) and the new order does not come before the scroller has been still (the card
    // waits 350 ms after the last scroll event; the 40 ms sampling and the timer's slack allow 60 ms under it).
    const firstNew = run.samples.findIndex((x) => x.order[0] !== PRICED[0]);
    const mid = firstNew === -1 ? run.samples : run.samples.slice(0, firstNew);
    const prev = firstNew > 0 ? run.samples[firstNew - 1] : null;
    const reorderAt = firstNew === -1 ? Infinity : run.samples[firstNew].t;
    const lastScrollAt = prev ? prev.t - prev.sinceScroll : -Infinity;
    const heldOk = mid.length > 0 && mid.every((x) => same(x.order, [...PRICED, 'bricklink', 'GROUP'])) && reorderAt - lastScrollAt >= 290;
    // No jump: while the user scrolls, Tesco's tile only moves with the scroll (left, never right); across the
    // reorder (a tile put in front of it) it stays where it is on the screen, to a pixel or two.
    const tescoMid = mid.map((x) => x.tesco);
    const movesWithScroll = tescoMid.every((v, i) => v !== null && (i === 0 || v <= tescoMid[i - 1] + 1));
    const across = prev && firstNew !== -1 ? Math.abs(run.samples[firstNew].tesco - prev.tesco) : Infinity;
    const last = run.samples[run.samples.length - 1];
    check(`${label}: mid-scroll the tiles keep their order (the new price waits behind the others)`, heldOk, `${mid.length} samples held, the new order shown ${reorderAt === Infinity ? 'never' : reorderAt + ' ms after the refresh'}, ${Math.round(reorderAt - lastScrollAt)} ms after the last scroll event`);
    check(`${label}: ... the tiles only move with the user's scroll, and do not jump when the new order shows (${across} px)`, movesWithScroll && across <= 2, `Tesco's tile at ${tescoMid.join(',')} px, then ${firstNew === -1 ? 'never reordered' : run.samples[firstNew].tesco}`);
    await shot(page, `${label}-5-settled-after-scroll`, { fullPage: true });
    check(`${label}: once the scroller is still BrickLink takes its place first`, same(last.order, ['bricklink', ...PRICED, 'GROUP']), last.order.join(','));
    console.log(`INFO ${label}: timeline (ms from the click; the refresh landed at ${run.landedAt}): ${run.events.map((e) => `${e.at}:${e.what}:${e.first ?? e.scrollLeft}`).join(' ')}; before: ${run.orderBefore.join('>')}`);
    console.log(`INFO ${label}: scrollLeft ${Math.round(run.scrollBefore)} at the landing, ${last.scrollLeft} settled; samples (t ms, since scroll ms, first tile, scrollLeft, Tesco's left): ${run.samples.map((x) => `${x.t}/${x.sinceScroll}/${x.order[0]}/${x.scrollLeft}/${x.tesco}`).join(' ')}`);
  } else {
    console.log(`INFO ${label}: the tiles do not overflow here (${Math.round(s.scrollWidth)} px in ${Math.round(s.clientWidth)} px), so there is nothing to scroll and the hold is not exercised`);
  }

  check(`${label}: no pageerror`, errors.length === 0, errors.join('; '));
  await context.close();
}

// Demo Mode, the real App: every card's tiles are in the same order on the list and on the Deals view.
const DEFAULT_ORDER = ['amazon', 'bricklink', 'arukereso', 'kocka', 'kockaaruhaz', 'tesco', 'alza'];
const invariant = (cards) => {
  const bad = [];
  for (const [i, c] of cards.entries()) {
    const groupAt = c.order.indexOf('GROUP');
    const ids = c.order.filter((x) => x !== 'GROUP');
    if (groupAt !== -1 && groupAt !== c.order.length - 1) bad.push(`card ${i}: the small tile is not last`);
    if (c.order.includes('?')) bad.push(`card ${i}: an unknown child`);
    const ranks = ids.map((id) => DEFAULT_ORDER.indexOf(id));
    if (ranks.some((r) => r < 0) || ranks.some((r, k) => k > 0 && r < ranks[k - 1])) bad.push(`card ${i}: ${ids.join(',')} is not in the source list's order`);
    if (/N\/A/.test(c.text)) bad.push(`card ${i}: an N/A tile`);
  }
  return bad;
};
const allCards = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('div.snap-x')].map((scroller) => ({
      order: [...scroller.children].map((c) =>
        c.hasAttribute('data-priced-source') ? c.getAttribute('data-priced-source') : c.hasAttribute('data-no-price-group') ? 'GROUP' : '?'
      ),
      text: scroller.innerText,
      names: [...scroller.querySelectorAll('[data-no-price-group] li')].map((li) => li.textContent),
    }))
  );

async function demoChecks(browser, label, viewport, extra, offsite) {
  const context = await browser.newContext({ viewport, ...extra });
  const here = new URL(base).host;
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host === here || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    if (u.host === 'images.brickset.com') return route.continue();
    offsite.push(u.origin + u.pathname);
    return route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => {
    if (!/WebSocket/i.test(e.message)) errors.push(e.message);
  });
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.getByText('Try Demo Mode', { exact: false }).click();
  await settle(page, 1500);

  let cards = await allCards(page);
  check(`${label}: Demo Mode, the sets list: price tiles are drawn (${cards.length} cards)`, cards.length >= 4, String(cards.length));
  const bad = invariant(cards);
  check(`${label}: ... priced first in the source list's order, the small tile last, no N/A`, bad.length === 0, bad.join('; '));
  console.log(`INFO ${label}: list orders: ${cards.map((c) => c.order.join('>')).join(' | ')}`);
  check(`${label}: ... some card shows the small tile with names (a real mix of priced and not)`, cards.some((c) => c.order.includes('GROUP') && c.order.length > 1));
  await page.locator('div.snap-x').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot(page, `${label}-6-demo-list`, { fullPage: false });

  const button = page.getByRole('button', { name: /^Deals, \d+ now$/ });
  await button.click();
  await settle(page, 700);
  cards = await allCards(page);
  const badDeals = invariant(cards);
  check(`${label}: Demo Mode, the Deals view: the same order (${cards.length} cards)`, cards.length >= 3 && badDeals.length === 0, badDeals.join('; ') || String(cards.length));
  console.log(`INFO ${label}: deals orders: ${cards.map((c) => c.order.join('>')).join(' | ')}`);
  await page.locator('div.snap-x').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot(page, `${label}-7-demo-deals`, { fullPage: false });

  check(`${label}: no pageerror (Demo Mode)`, errors.length === 0, errors.join('; '));
  await context.close();
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];
  for (const [label, viewport, extra] of [
    ['pc', { width: 1300, height: 900 }, {}],
    ['phone', { width: 390, height: 844 }, { deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ]) {
    await harnessChecks(browser, label, viewport, extra, offsite);
    await demoChecks(browser, label, viewport, extra, offsite);
  }
  // The app's own start-up tries Google's sign-in script and the PC's tray service on 127.0.0.1:47380; both were
  // stopped here (the route aborts every request off the dev server), so they are listed, not failures.
  const expected = (u) => u === 'https://accounts.google.com/gsi/client' || u === 'http://127.0.0.1:47380/health';
  const strange = offsite.filter((u) => !expected(u));
  console.log(`INFO requests stopped off the dev server: ${[...new Set(offsite)].join(', ') || 'none'}`);
  check('nothing but the app\'s own start-up requests left the dev server (all stopped)', strange.length === 0, strange.join(', '));
  await browser.close();
  console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
