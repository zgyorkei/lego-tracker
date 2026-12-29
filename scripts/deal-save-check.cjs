// LT.DEAL-SAVE-PHONE: checks that a deal percentage reaches the account, in a phone-sized viewport and a PC-sized
// window, in the installed Edge. It mounts the real useDealThreshold hook, DealStepper and DealThresholdDialog
// (scripts/deal-save-harness.tsx) over a fake backend, so no Firebase and nobody's data is involved:
//   - what a phone keyboard types ("30%", "12,") is accepted;
//   - a change followed at once by leaving the page, or by the page being hidden (visibilitychange, pagehide),
//     is written at once, not after the 700 ms pause;
//   - a value the account has not confirmed survives a reload, is sent again and is not replaced by the older
//     stored one;
//   - a refused save (permission-denied) is shown, for the global and for a set's own percentage;
//   - a set's own percentage typed on the phone keyboard saves through the dialog.
//
//   PORT=3144 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/deal-save-check.cjs [baseUrl]                                       (default http://localhost:3144)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped. Not in CI.
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3144').replace(/\/+$/, '');
const url = `${base}/scripts/deal-save-harness.html`;
const out = path.join(root, 'docs', 'screens', 'LT.DEAL-SAVE-PHONE');
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const saves = (page) => page.evaluate(() => window.__fake.saves.slice());
const setSaves = (page) => page.evaluate(() => window.__fake.setSaves.slice());

async function open(browser, viewport, extra, offsite, mode) {
  const context = await browser.newContext({ viewport, ...extra });
  const here = new URL(base).host;
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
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
  await page.getByRole('textbox', { name: 'global deal percentage' }).waitFor({ timeout: 30000 });
  if (mode) await page.evaluate((m) => (window.__fake.mode = m), mode);
  return { context, page, errors };
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const offsite = [];

  for (const [label, viewport, extra] of [
    ['pc', { width: 1300, height: 900 }, {}],
    ['phone', { width: 390, height: 844 }, { deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ]) {
    // 1. What a phone keyboard types.
    {
      const { context, page, errors } = await open(browser, viewport, extra, offsite);
      const field = page.getByRole('textbox', { name: 'global deal percentage' });
      check(`${label}: the field is text with a numeric keypad`, (await field.getAttribute('type')) === 'text' && (await field.getAttribute('inputmode')) === 'numeric');
      await field.fill('30%');
      await page.waitForTimeout(1000);
      check(`${label}: "30%" is accepted and saved once`, same(await saves(page), [30]), JSON.stringify(await saves(page)));
      check(`${label}: it shows 30`, (await page.getByTestId('global-value').textContent()) === '30');
      await field.fill('');
      await field.pressSequentially('12,');
      check(`${label}: "12," stays in the field while typing`, (await field.inputValue()) === '12,', await field.inputValue());
      await field.blur();
      await page.waitForTimeout(1000);
      check(`${label}: on blur the unfinished "12," settles on 12 and saves it`, (await field.inputValue()) === '12' && (await saves(page)).at(-1) === 12, `${await field.inputValue()} ${JSON.stringify(await saves(page))}`);
      check(`${label}: no pageerror (typing)`, errors.length === 0, errors.join('; '));
      await context.close();
    }

    // 2. Change, then leave at once: written at once, not after the pause.
    {
      const { context, page } = await open(browser, viewport, extra, offsite);
      await page.getByRole('button', { name: 'Raise global deal percentage' }).click();
      await page.getByRole('button', { name: 'Leave' }).click();
      const now = await saves(page);
      check(`${label}: change then leave writes at once`, same(now, [21]), JSON.stringify(now));
      await page.waitForTimeout(1000);
      check(`${label}: ... and only once`, same(await saves(page), [21]), JSON.stringify(await saves(page)));
      await context.close();
    }

    // 3. Change, then the page is hidden (the phone locks or the app goes to the background).
    for (const kind of ['visibilitychange', 'pagehide']) {
      const { context, page } = await open(browser, viewport, extra, offsite);
      const raise = page.getByRole('button', { name: 'Raise global deal percentage' });
      await raise.click();
      await raise.click();
      check(`${label}: nothing is written yet inside the pause`, same(await saves(page), []), JSON.stringify(await saves(page)));
      await page.evaluate((k) => {
        if (k === 'visibilitychange') {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
        } else {
          window.dispatchEvent(new Event('pagehide'));
        }
      }, kind);
      check(`${label}: ${kind} writes the waiting value at once`, same(await saves(page), [22]), JSON.stringify(await saves(page)));
      await context.close();
    }

    // 4. An unconfirmed value survives a reload, is sent again and is not replaced by the older stored one.
    {
      const { context, page } = await open(browser, viewport, extra, offsite, 'offline');
      await page.getByRole('button', { name: 'Raise global deal percentage' }).click();
      await page.getByRole('button', { name: 'Leave' }).click();
      check(`${label}: offline, the leave still tries the write`, same(await saves(page), [21]), JSON.stringify(await saves(page)));
      const kept = await page.evaluate(() => localStorage.getItem('bt.deals.threshold.unsaved.v1.check-uid'));
      check(`${label}: the value the account has not confirmed is kept on the device`, kept === '21', String(kept));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByRole('textbox', { name: 'global deal percentage' }).waitFor({ timeout: 30000 });
      await page.waitForTimeout(500);
      check(`${label}: after the reload it is sent again`, same(await saves(page), [21]), JSON.stringify(await saves(page)));
      check(`${label}: and the older stored 20 did not replace it`, (await page.getByTestId('global-value').textContent()) === '21');
      check(`${label}: once confirmed the device keeps nothing back`, (await page.evaluate(() => localStorage.getItem('bt.deals.threshold.unsaved.v1.check-uid'))) === null);
      await context.close();
    }

    // 5. A refused save is shown, not left to fall back quietly.
    {
      const { context, page, errors } = await open(browser, viewport, extra, offsite, 'refuse');
      await page.getByRole('button', { name: 'Raise global deal percentage' }).click();
      await page.waitForTimeout(1000);
      const alert = page.getByTestId('global-error');
      const text = (await alert.count()) === 1 ? await alert.textContent() : '';
      check(`${label}: a refused global save says so`, /Firebase refused to save your deal percentage/.test(text) && /kept on this device/.test(text), text);
      await page.screenshot({ path: path.join(out, `${label}-global-refused.png`) });
      check(`${label}: no pageerror (refused global)`, errors.length === 0, errors.join('; '));
      await context.close();
    }

    // 6. A set's own percentage: typed on the phone keyboard, saved by the dialog; a refusal is shown.
    {
      const { context, page, errors } = await open(browser, viewport, extra, offsite);
      await page.getByRole('button', { name: 'Change this set' }).click();
      const dialog = page.getByRole('dialog', { name: 'Deal percentage of Rivendell' });
      await dialog.waitFor();
      await dialog.getByRole('textbox', { name: "this set's own percentage" }).fill('35%');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await page.waitForTimeout(300);
      check(`${label}: the dialog closes on Save`, (await page.getByRole('dialog').count()) === 0);
      check(`${label}: the set's own 35 is written once`, same(await setSaves(page), [{ id: 'set-1', updates: { dealThreshold: 35 } }]), JSON.stringify(await setSaves(page)));
      check(`${label}: and shown`, (await page.getByTestId('own-value').textContent()) === '35');

      await page.evaluate(() => (window.__fake.mode = 'refuse'));
      await page.getByRole('button', { name: 'Change this set' }).click();
      await dialog.waitFor();
      await dialog.getByRole('textbox', { name: "this set's own percentage" }).fill('40');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await page.waitForTimeout(300);
      const alert = page.getByTestId('own-error');
      const text = (await alert.count()) === 1 ? await alert.textContent() : '';
      check(`${label}: a refused own save says so`, /refused to save this set's deal percentage/.test(text), text);
      check(`${label}: and the value falls back to 35`, (await page.getByTestId('own-value').textContent()) === '35');
      await page.screenshot({ path: path.join(out, `${label}-own-refused.png`) });
      check(`${label}: no pageerror (own)`, errors.length === 0, errors.join('; '));
      await context.close();
    }
  }

  const unexpected = offsite.filter((u) => !/^http:\/\/127\.0\.0\.1:\d+\/health$/.test(u) && !u.startsWith('https://accounts.google.com/gsi/'));
  check('nothing else left the dev server', unexpected.length === 0, unexpected.join(', '));
  await browser.close();
  console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
