// Checks the built pages in Edge (Playwright over its pipe) and takes screenshots of each screen after
// the clicks a reader would make. Not in CI. Run: node shots.mjs <output folder>
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
const require = createRequire('C:/git_personal/lego-tracker/service/package.json');
const { chromium } = require('playwright-core');
const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.argv[2];

const steps = {
  a: { id: 'a', phone: [['.pane.on .hl'], ['.jump [data-jump=src]'], ['.step button[data-d="1"]']], pc: [['.pane.on .hl']] },
  b: { id: 'b', phone: [['.pane.on .hl'], ['.drop .mi[data-go=set]'], ['.lrow[data-go=cur]'], ['.lrow[data-v=EUR]'], ['.pane.on .backl'], ['.pane.on .lrow[data-go=src]'], ['.pane.on .lrow[data-go=srced]']], pc: [['.pane.on .hl'], ['.drop .mi[data-go=p-data]'], ['.rail [data-go=p-src]'], ['.btn.mini[data-go=p-srced]']] },
  c: { id: 'c', phone: [['.pane.on .hl'], ['.cg [data-v=EUR]'], ['[data-show=srced]']], pc: [['.pane.on .hl'], ['[data-show=srced]']] },
  d: { id: 'd', phone: [['.pane.on .hl'], ['.acc.big:nth-of-type(4) > summary'], ['.acc.big:nth-of-type(4) .acc > summary']], pc: [['.pane.on .hl'], ['.acc.big:nth-of-type(4) > summary']] },
};

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()));
for (const k of Object.keys(steps)) {
  await page.goto(pathToFileURL(join(dir, k + '.html')).href);
  await page.screenshot({ path: join(outDir, `${k}-full.png`), fullPage: true });
  for (const kind of ['phone', 'pc']) {
    const fig = page.locator(`[data-fig=${k}${kind === 'phone' ? 'ph' : 'pc'}]`);
    await fig.scrollIntoViewIfNeeded();
    await fig.screenshot({ path: join(outDir, `${k}-${kind}-0.png`) });
    let n = 0;
    for (const [sel] of steps[k][kind]) {
      n++;
      const t = fig.locator(sel).first();
      if (!(await t.count())) { console.log('MISSING', k, kind, sel); continue; }
      await t.click({ timeout: 4000 }).catch((e) => console.log('CLICKFAIL', k, kind, sel, e.message.split('\n')[0]));
      await page.waitForTimeout(150);
      await fig.screenshot({ path: join(outDir, `${k}-${kind}-${n}.png`) });
    }
  }
}
await page.goto(pathToFileURL(join(dir, 'index.html')).href);
await page.locator('.q input').first().check();
await page.locator('.q textarea').first().fill('first comment');
await page.locator('#extra').fill('extra words');
const text = await page.locator('#out').textContent();
console.log(text.split('\n').slice(0, 8).join('\n'));
console.log('has extra:', text.includes('extra words'), 'has comment:', text.includes('first comment'));
await page.screenshot({ path: join(outDir, 'index-full.png'), fullPage: true });
await browser.close();
