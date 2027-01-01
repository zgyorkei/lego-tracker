// LT.SCANNER.MAKE: checks the Scanner (the user: "a scanner that checks the codes on the boxes and shows which minifig
// is in the box / it should only be available in the pwa of lego tracker, as a new menu in the bottom bar called
// Scanner") in the installed Edge, in Demo Mode (the seed table, nobody's data):
//   - a phone (390 x 844, an Android user agent, so isPhoneDevice is true): the bottom bar's fifth cell, /scanner, a
//     fake camera showing a Data Matrix made here with zxing-wasm's writer (read by the zxing-wasm fallback, since Edge
//     on Windows has no BarcodeDetector), a camera that is refused, and the typed code for each result;
//   - a PC (1280 x 800, and a narrow 390 px window with the PC's own user agent): no Scanner anywhere, /scanner is the
//     sets list.
// Takes the screenshots under docs/screens/LT.SCANNER.MAKE/.
//
//   PORT=3152 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/scanner-check.cjs [baseUrl]                                                          (default http://localhost:3152)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped and listed, except the figure pictures on
// le0pard/lego-scanner's GitHub. GET /api/minifig-codes/sources is answered here, so the live sources are never read.
// Not in CI.
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3152').replace(/\/+$/, '');
const out = path.join(root, 'docs', 'screens', 'LT.SCANNER.MAKE');
fs.mkdirSync(out, { recursive: true });

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
/** A Series 30 box from the EU factory: Cyber Samurai (6652344, S), as the large Data Matrix reads. */
const BOX_PAYLOAD = '6652344 246S3 13916839 000341';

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
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function openDemo(page, address = '/') {
  await page.goto(base + address, { waitUntil: 'domcontentloaded' });
  await page.getByText('Try Demo Mode', { exact: false }).click();
  await settle(page, 1500);
}

async function guard(context, offsite, sourceCalls) {
  const here = new URL(base).host;
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host === here && u.pathname === '/api/minifig-codes/sources') {
      sourceCalls.push(u.pathname);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ checkedAt: new Date().toISOString(), series: [], problems: [] }),
      });
    }
    if (u.host === here || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    if ((u.origin + u.pathname).startsWith('https://raw.githubusercontent.com/le0pard/lego-scanner/main/src/lib/assets/')) return route.continue();
    offsite.push(u.origin + u.pathname);
    return route.abort();
  });
}

/** A camera that films the given picture (an SVG), or one that is refused. Runs before the page's own code. */
function fakeCamera({ svg, refuse }) {
  const md = navigator.mediaDevices;
  if (!md) return;
  md.getUserMedia = async () => {
    window.__cameraAsked = (window.__cameraAsked || 0) + 1;
    if (refuse) throw new DOMException('Permission denied', 'NotAllowedError');
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,' + btoa(svg);
    await img.decode();
    const draw = () => {
      ctx.fillStyle = '#d9d2c3';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(460, 180, 360, 360);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 500, 220, 280, 280);
    };
    draw();
    setInterval(draw, 100);
    return canvas.captureStream(15);
  };
}

const bar = (page) => page.locator('nav[data-status-filter="bar"]');
const scannerCell = (page) => bar(page).locator('[data-tab-scanner]');
const scannerView = (page) => page.locator('[data-scanner-view]');

async function typeCode(page, code) {
  await page.locator('[data-manual-code]').fill(code);
  await page.getByRole('button', { name: 'Look up' }).click();
  await page.locator('[data-scanner-result]').waitFor({ timeout: 15000 });
  await page.waitForTimeout(200);
  return {
    tone: await page.locator('[data-scanner-result]').getAttribute('data-tone'),
    title: (await page.locator('[data-result-title]').innerText()).trim(),
    figures: await page.locator('[data-result-figure]').count(),
    text: await page.locator('[data-scanner-result]').innerText(),
  };
}

(async () => {
  const { writeBarcode } = await import(
    pathToFileURL(path.join(root, 'node_modules', 'zxing-wasm', 'dist', 'es', 'writer', 'index.js')).href
  );
  const written = await writeBarcode(BOX_PAYLOAD, { format: 'DataMatrix', scale: 8 });
  if (written.error) throw new Error(`Data Matrix not written: ${written.error}`);

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];
  const sourceCalls = [];

  // ---------------------------------------------------------------- phone
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent: ANDROID_UA,
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    await guard(context, offsite, sourceCalls);
    await context.addInitScript(fakeCamera, { svg: written.svg, refuse: false });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => {
      if (!/WebSocket closed without opened/.test(String(e))) errors.push(String(e));
    });
    await openDemo(page);
    check('phone: the page sees a phone', await page.evaluate(() => /Android/.test(navigator.userAgent)));
    check('phone: the bottom bar has five cells', (await bar(page).locator('[data-tab]').count()) === 5, await bar(page).locator('[data-tab]').count());
    check('phone: Scanner is the last cell, after Magazines', (await scannerCell(page).isVisible()) && (await bar(page).locator('[data-tab]').nth(4).getAttribute('data-tab-scanner')) === '', await scannerCell(page).innerText());
    check('phone: the header has no Scanner button', (await page.locator('header').getByText('Scanner', { exact: true }).count()) === 0);
    check('phone: no sideways scroll on the sets', (await overflow(page)) <= 0, await overflow(page));
    const fit = await bar(page).evaluate((nav) =>
      [...nav.querySelectorAll('[data-tab]')].map((b) => {
        const s = b.querySelector('span').getBoundingClientRect();
        const r = b.getBoundingClientRect();
        return s.left >= r.left - 0.5 && s.right <= r.right + 0.5;
      })
    );
    check('phone: every word fits its cell at 390 px', fit.every(Boolean), fit.join(','));
    await shot(page, 'phone-sets-bar');

    // The cell opens /scanner, lit, with no status cell lit.
    await scannerCell(page).click();
    await settle(page, 800);
    check('phone: the Scanner cell opens /scanner', pathOf(page) === '/scanner' && (await scannerView(page).isVisible()), pathOf(page));
    check('phone: the Scanner cell is lit there', (await scannerCell(page).getAttribute('aria-pressed')) === 'true');
    check('phone: no other cell is lit in the Scanner', (await bar(page).locator('[data-tab]:not([data-tab-scanner])[aria-pressed="true"]').count()) === 0);
    await page.locator('[data-table-line]').filter({ hasText: 'box codes in' }).waitFor({ timeout: 10000 });
    const tableLine = await page.locator('[data-table-line]').innerText();
    check('phone: the table line names the sources and that it is community data', /le0pard\/lego-scanner \(MIT\)/.test(tableLine) && /community data/.test(tableLine) && /the copy built into the app/.test(tableLine), tableLine);
    check('phone: the camera waits for a press', (await page.locator('[data-camera-state]').getAttribute('data-camera-state')) === 'idle');
    check('phone: no sideways scroll in the Scanner', (await overflow(page)) <= 0, await overflow(page));
    await shot(page, 'phone-scanner', { fullPage: true });

    // The fake camera films the box's Data Matrix; the zxing-wasm reader names the figure.
    await page.locator('[data-start-camera]').click();
    await page.locator('[data-camera-state="scanning"]').waitFor({ timeout: 20000 }).catch(() => {});
    const scanning = await page.locator('[data-camera-state]').getAttribute('data-camera-state');
    check('phone: the camera starts and the reader looks for a code', scanning === 'scanning' || (await page.locator('[data-scanner-result]').count()) > 0, scanning);
    if (scanning === 'scanning') await shot(page, 'phone-scanning');
    await page.locator('[data-scanner-result]').waitFor({ timeout: 20000 }).catch(() => {});
    const camTitle = (await page.locator('[data-result-title]').innerText().catch(() => '')).trim();
    const camText = await page.locator('[data-scanner-result]').innerText().catch(() => '');
    check('phone: the camera read names Cyber Samurai of Series 30', camTitle === 'This is Cyber Samurai' && /Series 30/.test(camText), camTitle);
    check('phone: the result shows the factory and that both sources list it', /factory S \(Czech Republic/.test(camText) && /Listed by both sources/.test(camText));
    check('phone: the camera read says where it came from', /Read by the camera: 6652344 246S3/.test(camText));
    check('phone: the camera stops after a figure code', (await page.locator('[data-camera-state]').getAttribute('data-camera-state')) === 'idle');
    await page.locator('[data-result-figure] img').first().evaluate((img) => img.decode()).catch(() => {});
    check('phone: the figure has its picture from the source', (await page.locator('[data-result-figure] img').count()) === 1);
    check('phone: the camera read asked no source', sourceCalls.length === 0, sourceCalls.length);
    // A viewport shot with the result in view: a full-page one draws the sticky header where the page was scrolled.
    // Centred, so neither the sticky header nor the bottom bar covers it.
    await page.locator('[data-scanner-result]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    await shot(page, 'phone-camera-result');

    // The typed code, for each result.
    const typed = await typeCode(page, '6472867 S');
    check('phone: typed 6472867 S is Sprinter of Series 25 (71045)', typed.tone === 'found' && typed.title === 'This is Sprinter' && /Series 25 \(71045\)/.test(typed.text), `${typed.tone}: ${typed.title}`);
    const odd = await typeCode(page, '6472867 R');
    check('phone: a box from the other factory is flagged as less certain', odd.tone === 'found' && /less certain/.test(odd.text), odd.text.slice(0, 80));
    const series = await typeCode(page, '5702017595573');
    check('phone: the product barcode names the series and lists every figure, not one', series.tone === 'series' && /Series 25/.test(series.title) && series.figures >= 12, `${series.title}, ${series.figures} figures`);
    await shot(page, 'phone-series-barcode');
    const before = sourceCalls.length;
    const missing = await typeCode(page, '6999999');
    check('phone: a figure code that is not in the table is said so', missing.tone === 'missing' && missing.title === 'Figure not recognised', missing.title);
    check('phone: the missing code checked the trusted sources once', sourceCalls.length === before + 1, sourceCalls.length - before);
    check('phone: the result says what the check did', /trusted sources were checked just now/.test(missing.text), missing.text.slice(-140));
    await shot(page, 'phone-not-in-table');
    const again = await typeCode(page, '6999998');
    check('phone: a second missing code within the hour does not ask again', sourceCalls.length === before + 1 && /less than an hour ago/.test(again.text));
    const bad = await typeCode(page, 'hello');
    check('phone: text that is no box code is not recognised', bad.tone === 'unknown' && bad.title === 'Code not recognised', bad.title);
    await shot(page, 'phone-not-recognised');

    // Back and a cell go back to the sets; a direct load opens the Scanner.
    await page.goBack();
    await settle(page, 400);
    check('phone: Back returns to the sets', pathOf(page) === '/' && (await scannerView(page).count()) === 0, pathOf(page));
    await openDemo(page, '/scanner');
    check('phone: a direct load of /scanner opens the Scanner', pathOf(page) === '/scanner' && (await scannerView(page).isVisible()), pathOf(page));
    await bar(page).locator('[data-tab]').nth(1).click();
    await settle(page, 400);
    check('phone: a status cell goes back to the sets', pathOf(page) === '/' && (await scannerView(page).count()) === 0, pathOf(page));

    // Narrower phones: the five words still fit.
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await page.waitForTimeout(300);
      const over = await bar(page).evaluate((nav) =>
        [...nav.querySelectorAll('[data-tab]')]
          .map((b) => {
            const s = b.querySelector('span').getBoundingClientRect();
            const r = b.getBoundingClientRect();
            const fit = s.left >= r.left - 0.5 && s.right <= r.right + 0.5;
            return fit ? null : `${b.innerText.trim()} ${Math.round(s.width)} in ${Math.round(r.width)}`;
          })
          .filter(Boolean)
      );
      check(`phone: every word fits its cell at ${width} px`, over.length === 0, over.join(', '));
      check(`phone: no sideways scroll at ${width} px`, (await overflow(page)) <= 0, await overflow(page));
      if (width === 320) await shot(page, 'phone-320-bar');
    }
    check('phone: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---------------------------------------------------------------- phone, camera refused
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: ANDROID_UA, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await guard(context, offsite, sourceCalls);
    await context.addInitScript(fakeCamera, { svg: written.svg, refuse: true });
    const page = await context.newPage();
    await openDemo(page, '/scanner');
    await page.locator('[data-start-camera]').click();
    await page.locator('[data-camera-state="denied"]').waitFor({ timeout: 10000 }).catch(() => {});
    const line = await page.locator('[data-camera-state]').innerText();
    check('phone: a refused camera is said, with the way out', (await page.locator('[data-camera-state]').getAttribute('data-camera-state')) === 'denied' && /camera is blocked/.test(line) && /type the code/.test(line), line);
    check('phone: the refusal is an alert', (await page.locator('[data-camera-state][role="alert"]').count()) === 1);
    check('phone: Start camera is offered again', await page.locator('[data-start-camera]').isVisible());
    await shot(page, 'phone-camera-denied');
    await context.close();
  }

  // ---------------------------------------------------------------- PC
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await guard(context, offsite, sourceCalls);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => {
      if (!/WebSocket closed without opened/.test(String(e))) errors.push(String(e));
    });
    await openDemo(page);
    check('PC: no bottom bar on the PC layout', !(await bar(page).isVisible()));
    check('PC: no Scanner anywhere on the page', (await page.getByText('Scanner', { exact: true }).count()) === 0 && (await page.locator('[data-tab-scanner]').count()) === 0);
    // innerText follows the buttons' CSS uppercase, so the words are compared without case.
    const switchWords = (await page.locator('[data-status-filter="switch"] button').allInnerTexts()).join(',');
    check('PC: the toolbar switch has All, Planned and Purchased only', switchWords.toLowerCase() === 'all,planned,purchased', switchWords);
    await shot(page, 'pc-sets-no-scanner');
    await openDemo(page, '/scanner');
    check('PC: /scanner shows the sets list, not the Scanner', (await scannerView(page).count()) === 0 && (await page.locator('[data-status-filter="switch"]').isVisible()), pathOf(page));
    check('PC: no page errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // ---------------------------------------------------------------- PC, narrow window (the Chrome app on a PC)
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await guard(context, offsite, sourceCalls);
    const page = await context.newPage();
    await openDemo(page);
    check('PC narrow: the bottom bar shows (below 768 px)', await bar(page).isVisible());
    check('PC narrow: four cells, no Scanner (by the device, not the width)', (await bar(page).locator('[data-tab]').count()) === 4 && (await scannerCell(page).count()) === 0, await bar(page).locator('[data-tab]').count());
    await shot(page, 'pc-narrow-bar-no-scanner');
    await openDemo(page, '/scanner');
    check('PC narrow: /scanner shows the sets list', (await scannerView(page).count()) === 0, pathOf(page));
    await context.close();
  }

  // Demo Mode's own, expected outside requests (all stopped): Google sign-in, Brickset pictures of the sample sets, the
  // local service's health ping. Anything else is a failure.
  const unexpected = [...new Set(offsite)].filter(
    (u) => !/^(https:\/\/accounts\.google\.com\/gsi\/client|http:\/\/127\.0\.0\.1:47380\/health|https:\/\/images\.brickset\.com\/)/.test(u)
  );
  check("nothing but Demo Mode's known requests left the dev server", unexpected.length === 0, unexpected.join(', '));
  await browser.close();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(checks, null, 2));
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length} of ${checks.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
