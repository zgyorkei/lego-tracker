// LT.SET-EDIT: checks that an added set can be edited and that the edit is kept, in a phone-sized
// viewport and a PC-sized window, in the installed Edge. It mounts the real SetCard and its Edit dialog
// (scripts/set-edit-harness.tsx) over a fake account that keeps the sets in localStorage, so a reload
// gives back what a save kept, and no Firebase or anybody's data is involved:
//   - every card has one Edit button, on the phone and on the PC, and it opens the form with the set's values;
//   - a planned set: the deal percentage ("use the global" or "this set only") and the name change in ONE update
//     that carries only the changed fields; after a reload both are still there;
//   - Cancel, Escape and a save with nothing changed write nothing; a form with an error stays open and writes nothing;
//   - a changed number is saved with hasFetchedLegoInfo false and the card reads the details again by itself;
//   - a purchased set shows the quantity and no deal percentage;
//   - a refused save (permission-denied) is said on the card;
//   - the dialog fits the screen and its Save button can be reached.
//
//   PORT=3144 VITE_GOOGLE_CLIENT_ID=000000000000-check.apps.googleusercontent.com npx tsx server.ts   (one terminal)
//   node scripts/set-edit-check.cjs [baseUrl]                                        (default http://localhost:3144)
//
// Uses the service package's playwright-core (npm --prefix service ci); Playwright starts Edge itself, over its pipe
// (no remote debugging port). Every request off the dev server is stopped. Not in CI.
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const { chromium } = require(path.join(root, 'service', 'node_modules', 'playwright-core'));
const base = (process.argv[2] || 'http://localhost:3144').replace(/\/+$/, '');
const url = `${base}/scripts/set-edit-harness.html`;
const out = path.join(root, 'docs', 'screens', 'LT.SET-EDIT');
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const updates = (page) => page.evaluate(() => window.__fake.updates.slice());
// An update's fields as a sorted list, so the order they were written in does not matter.
const fieldsOf = (u) => Object.keys(u.updates).sort();

async function open(browser, viewport, extra, offsite, lookups) {
  const context = await browser.newContext({ viewport, ...extra });
  const here = new URL(base).host;
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.host === here && u.pathname.startsWith('/api/lego/')) {
      // The details lookup of a changed number: an answer from the check, never the live shops.
      lookups.push(decodeURIComponent(u.pathname.slice('/api/lego/'.length)));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          name: 'Looked-up name',
          image: null,
          priceHuf: 0,
          url: null,
          theme: '',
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
    const edits = page.getByRole('button', { name: 'Edit set', exact: true });
    check(`${label}: every card has one Edit button (2 sets)`, (await edits.count()) === 2, String(await edits.count()));

    // 1. Open the planned set's form: the current values are in it.
    await edits.first().click();
    const dialog = page.getByRole('dialog', { name: 'Edit Rivendell' });
    await dialog.waitFor();
    check(`${label}: the form shows the number`, (await dialog.getByLabel('Set number').inputValue()) === '10316');
    check(`${label}: ... the name`, (await dialog.getByLabel('Name', { exact: true }).inputValue()) === 'Rivendell');
    check(`${label}: ... the theme`, (await dialog.getByLabel('Theme', { exact: true }).inputValue()) === 'Icons');
    const globalRadio = dialog.getByRole('radio', { name: /Use the global percentage/ });
    check(`${label}: a set with no percentage of its own follows the global one`, await globalRadio.isChecked());
    check(`${label}: a planned set has no quantity field`, (await dialog.getByLabel('Quantity bought').count()) === 0);
    const box = await dialog.boundingBox();
    check(`${label}: the dialog fits the screen`, box !== null && box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height, JSON.stringify(box));
    await page.screenshot({ path: path.join(out, `${label}-edit-open.png`) });

    // 2. Cancel, Escape and an unchanged Save write nothing.
    await dialog.getByLabel('Name', { exact: true }).fill('Changed my mind');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.waitForTimeout(300);
    check(`${label}: Cancel closes the form`, (await page.getByRole('dialog').count()) === 0);
    check(`${label}: ... and writes nothing`, same(await updates(page), []));
    check(`${label}: ... and the card keeps its name`, (await page.getByRole('heading', { name: 'Rivendell', exact: true }).count()) === 1);
    await edits.first().click();
    await dialog.waitFor();
    check(`${label}: the form opens again with the set's name, not the abandoned one`, (await dialog.getByLabel('Name', { exact: true }).inputValue()) === 'Rivendell');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    check(`${label}: Escape closes it, writing nothing`, (await page.getByRole('dialog').count()) === 0 && same(await updates(page), []));
    await edits.first().click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(300);
    check(`${label}: Save with nothing changed closes the form and writes nothing`, (await page.getByRole('dialog').count()) === 0 && same(await updates(page), []));

    // 3. A form with an error stays open and writes nothing.
    await edits.first().click();
    await dialog.waitFor();
    await dialog.getByLabel('Name', { exact: true }).fill('   ');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(200);
    check(`${label}: an empty name stays in the form with a message`, (await dialog.getByRole('alert').textContent()) === 'Give the set a name.' && (await page.getByRole('dialog').count()) === 1);
    check(`${label}: ... and nothing is written`, same(await updates(page), []));
    await dialog.getByLabel('Set number').fill('not a number!');
    await dialog.getByLabel('Name', { exact: true }).fill('Rivendell');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(200);
    check(`${label}: a bad set number is refused with a message`, /letters, digits and hyphens/.test((await dialog.getByRole('alert').first().textContent()) || ''));
    await page.screenshot({ path: path.join(out, `${label}-edit-error.png`) });
    await dialog.getByLabel('Set number').fill('10316');

    // 4. The deal percentage and the name, saved together in ONE update, and kept after a reload.
    await dialog.getByLabel('Name', { exact: true }).fill('Rivendell (LOTR)');
    await dialog.getByRole('radio', { name: /This set only/ }).check();
    await dialog.getByRole('textbox', { name: "this set's own percentage" }).fill('35');
    await dialog.getByRole('button', { name: 'Save', exact: true }).scrollIntoViewIfNeeded();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(400);
    check(`${label}: Save closes the form`, (await page.getByRole('dialog').count()) === 0);
    const first = await updates(page);
    check(`${label}: exactly one update is written`, first.length === 1, JSON.stringify(first));
    check(`${label}: ... for that set, with only the two changed fields`, first.length === 1 && first[0].id === 'set-planned-1' && same(fieldsOf(first[0]), ['dealThreshold', 'name']), JSON.stringify(first));
    check(`${label}: ... with the typed values`, first.length === 1 && first[0].updates.dealThreshold === 35 && first[0].updates.name === 'Rivendell (LOTR)');
    check(`${label}: the card shows the new name`, (await page.getByRole('heading', { name: 'Rivendell (LOTR)', exact: true }).count()) === 1);
    check(`${label}: ... and the set's own percentage on the deal chip`, (await page.getByRole('button', { name: /Deal at 35%, this set's own percentage/ }).count()) === 1);
    check(`${label}: no details lookup for a name and a percentage`, lookups.length === 0, lookups.join(','));
    await page.screenshot({ path: path.join(out, `${label}-edit-saved.png`) });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Rivendell (LOTR)', exact: true }).waitFor({ timeout: 30000 });
    check(`${label}: after a reload the new name is kept`, (await page.getByRole('heading', { name: 'Rivendell (LOTR)', exact: true }).count()) === 1);
    check(`${label}: ... and the percentage is kept`, (await page.getByRole('button', { name: /Deal at 35%, this set's own percentage/ }).count()) === 1);
    await page.getByRole('button', { name: 'Edit set', exact: true }).first().click();
    const dialog2 = page.getByRole('dialog', { name: 'Edit Rivendell (LOTR)' });
    await dialog2.waitFor();
    check(`${label}: the reopened form has "This set only" chosen with 35`, (await dialog2.getByRole('radio', { name: /This set only/ }).isChecked()) && (await dialog2.getByRole('textbox', { name: "this set's own percentage" }).inputValue()) === '35');

    // 5. Back to the global percentage: the own one is cleared (null), nothing else written.
    await dialog2.getByRole('radio', { name: /Use the global percentage/ }).check();
    await dialog2.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(400);
    const afterClear = await updates(page);
    check(`${label}: choosing the global percentage writes only { dealThreshold: null }`, afterClear.length === 1 && same(afterClear[0], { id: 'set-planned-1', updates: { dealThreshold: null } }), JSON.stringify(afterClear));
    check(`${label}: ... and the chip is gone from the list`, (await page.getByRole('button', { name: /this set's own percentage/ }).count()) === 0);

    // 6. A changed number is saved and the card reads the details again by itself.
    await page.evaluate(() => (window.__fake.updates.length = 0));
    await page.getByRole('button', { name: 'Edit set', exact: true }).first().click();
    const dialog3 = page.getByRole('dialog', { name: 'Edit Rivendell (LOTR)' });
    await dialog3.waitFor();
    await dialog3.getByLabel('Set number').fill('10316-2');
    check(`${label}: a changed number says what saving will do`, /reads the set's details again/.test((await dialog3.getByRole('status').first().textContent()) || ''));
    await dialog3.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(1200);
    const numberUpdates = await updates(page);
    check(`${label}: the number is saved with hasFetchedLegoInfo false first`, numberUpdates.length >= 1 && same(fieldsOf(numberUpdates[0]), ['hasFetchedLegoInfo', 'setNumber']) && numberUpdates[0].updates.setNumber === '10316-2' && numberUpdates[0].updates.hasFetchedLegoInfo === false, JSON.stringify(numberUpdates[0]));
    check(`${label}: the card read the new number's details by itself`, same(lookups, ['10316-2']), JSON.stringify(lookups));
    check(`${label}: ... and stored them (hasFetchedLegoInfo true again)`, numberUpdates.some((u, i) => i > 0 && u.updates.hasFetchedLegoInfo === true), JSON.stringify(numberUpdates));

    // 7. A purchased set: quantity, no deal percentage.
    await page.evaluate(() => (window.__fake.updates.length = 0));
    await page.getByRole('button', { name: 'Edit set', exact: true }).nth(1).click();
    const dialog4 = page.getByRole('dialog', { name: 'Edit Millennium Falcon' });
    await dialog4.waitFor();
    check(`${label}: a purchased set shows its quantity`, (await dialog4.getByLabel('Quantity bought').inputValue()) === '2');
    check(`${label}: ... and no deal percentage`, (await dialog4.getByRole('radio').count()) === 0);
    await dialog4.getByLabel('Quantity bought').fill('0');
    await dialog4.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(200);
    check(`${label}: a quantity of 0 is refused`, /whole number from 1 to 99/.test((await dialog4.getByRole('alert').textContent()) || ''));
    await dialog4.getByLabel('Quantity bought').fill('3');
    await dialog4.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(400);
    const quantity = await updates(page);
    check(`${label}: a new quantity writes only { quantity: 3 }`, quantity.length === 1 && same(quantity[0], { id: 'set-ordered-1', updates: { quantity: 3 } }), JSON.stringify(quantity));

    // 8. A refused save is said on the card.
    await page.evaluate(() => (window.__fake.mode = 'refuse'));
    await page.getByRole('button', { name: 'Edit set', exact: true }).nth(1).click();
    await dialog4.waitFor();
    await dialog4.getByLabel('Name', { exact: true }).fill('Falcon, refused');
    await dialog4.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(500);
    const refused = page.getByRole('alert').filter({ hasText: 'Firebase refused to save the changes to this set' });
    check(`${label}: a refused save says so on the card, naming the rules`, (await refused.count()) === 1 && /setNumber and dealThreshold/.test((await refused.textContent()) || ''), String(await refused.count()));
    check(`${label}: ... and the card keeps its old name`, (await page.getByRole('heading', { name: 'Millennium Falcon', exact: true }).count()) === 1);
    await page.screenshot({ path: path.join(out, `${label}-edit-refused.png`) });

    check(`${label}: no pageerror`, errors.length === 0, errors.join('; '));
    await context.close();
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
